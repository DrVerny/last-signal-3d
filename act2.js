import * as THREE from 'three';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';
import { canvas, renderer, disposeScene, showFrameErrorBanner, healMorphsIfDirty, healMorphInfluences } from './core.js';
import { speakLine, stopSpeaking, initVoiceUI } from './speak.js';
import { registerHumans, updateSpeakingGestures } from './gestures.js';
import { registerLipSyncHumans } from './lipsync.js';
import { initSoundUI, setAmbient, setAmbientLevel, setTension, soundTick, sfxRepair, sfxTick, sfxPowerRestored, sfxBoom, sfxThud, sfxWhoosh, sfxHorn } from './sound.js';
import { runQTE, runHoldQTE, dismissQTE } from './qte.js';
import { initZamaUI } from './zama.js';
import { showActionBanner, hideActionBanner, showTrekGuide, hideTrekGuide, updateTrekGuide, flashScreen, dist2D, makeActionMarker, showBriefing, makePedestrian, updatePedestrian, makeCrowd, makePedestrianGroup, attachObstacles, separateCrowd } from './action.js';
import { makeRiggedPerson, updateRiggedPerson, getCrowdModels, onCrowdReady, applyLook, atlasImageReady } from './crowd.js';
import { grantPayout, openStore, getEquippedCarDef, getBalance, moneyFmt, spendMoney, getFuel, consumeFuelMiles } from './economy.js';
import { moveDelta, applyPlayerPresence, beginPlayerFrame, setPlayerPos, getPlayerPos, buildCar, buildPlayerCar, hasKey, giveKey, getAvatar, setAvatarPose, detachAvatar, getZoom, setThirdPerson, isThirdPerson, getCameraView, cycleCameraView, getDriveCameraView, cameraViewLabel, beginClimbCamera, endClimbCamera, frameClimbCamera, positionDriveCamera, resolveMove, addBoxCollider, clearPinchPointers, rollCarWheels } from './player.js';
import { buildAstoriaReal } from './astoria.js';
// THE LAST SIGNAL - Act II: City of Wires - 3D prototype
// Three missions from the script (short original dialogue in its spirit;
// no long verbatim copying): 1. The Delaware Line (Rondout Reservoir),
// 2. The Grid (Con Edison substation), 3. The Verrazzano (bridge, night).
// Trust, System Integrity and the Act I sealed choice carry over from
// localStorage (saved by Act I); defaults apply when played standalone.
// Single-page lifecycle (see acts.js): this module boots on import, and
// the act manager calls stopAct() before the next act loads. actActive
// gates the animate loop and input handlers so a stopped act cannot keep
// rendering or responding. It starts true because import is the start.
let actActive = true;
let actRaf = 0;
let act1 = { trust: 6, integrity: { Transit: 80, Water: 75, Power: 70, Comms: 40 }, sealedChoice: null, inventory: [], boardFound: false };
try {
  const saved = JSON.parse(localStorage.getItem('lastSignalAct1') || 'null');
  if (saved) act1 = { trust: saved.trust ?? 6, integrity: saved.integrity || act1.integrity, sealedChoice: saved.sealedChoice || null, inventory: saved.inventory || [], boardFound: !!saved.boardFound };
} catch (e) { /* private mode: defaults */ }
const state = {
  trust: act1.trust,
  integrity: { Transit: act1.integrity.Transit ?? 80, Water: act1.integrity.Water ?? 75, Power: act1.integrity.Power ?? 70, Comms: act1.integrity.Comms ?? 40 },
  inventory: act1.inventory.slice(),
  sealedChoice: act1.sealedChoice,
  mission: 1, stage: 'intro', bridgePath: 'undecided', evidence: act1.boardFound ? ['RESET board (Act I)'] : [],
  yaw: 0, pitch: 0, climbStep: 0, derrickDown: false, bombDisarmed: false, waterStable: false
};
const OBJ1 = [
  'Reach the Rondout control station - talk to Caleb: get out of the car, walk to Caleb',
  'Enter the valve room through the station door: take the key beside the door, click the door handle',
  'Balance the pressure: all three lines to 70% or more - click the valve wheels to raise each line',
  'Choose which line runs reduced for 2 hours - pick a choice',
  'Find the sabotage device - who built it? Click the device under the staircase'
];
const OBJ2 = [
  'Get past the guards - Caleb talks, Jade feeds him the jargon: walk up to the guards',
  'Find the key card and the passphrase: click the key card on the guard belt, read the log book',
  'Reroute the load before the logic bomb trips at 8:00 PM: click the SCADA terminal, set the feeders to total 100',
  'Read what was left on the wall: click the manifesto on the wall'
];
const OBJ3 = [
  'Climb the maintenance catwalk to the upper deck: press and hold the planks, hold S or the down arrow to climb back down',
  'Cross the gap - Caleb freezes: press SPACE or tap the prompt, then choose',
  'Face Derrick Shaw on the bridge: click Derrick Shaw',
  'Bring him down without breaking the bridge: pick a choice in the talk'
];
function setObjectives(list, doneCount) {
  document.getElementById('objList').innerHTML = list.map((o, i) =>
    `<li class="${i < doneCount ? 'done' : ''}">${o}</li>`).join('');
}
function updateHUD() {
  document.getElementById('trustBar').style.width = (state.trust * 10) + '%';
  document.getElementById('trustVal').textContent = state.trust + ' / 10';
  document.getElementById('intTransit').style.width = state.integrity.Transit + '%';
  document.getElementById('intWater').style.width = state.integrity.Water + '%';
  document.getElementById('intPower').style.width = state.integrity.Power + '%';
  document.getElementById('intComms').style.width = state.integrity.Comms + '%';
  document.getElementById('invList').textContent = state.inventory.length ? state.inventory.join(', ') : '- empty -';
}
let toastTimer = null;
function toast(msg) {
  const t = document.getElementById('toast'); t.textContent = msg; t.style.opacity = 1;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.style.opacity = 0; toastTimer = null; }, 4000);
}
function trust(n, why) { state.trust = Math.max(0, Math.min(10, state.trust + n)); updateHUD(); toast((n > 0 ? 'Trust +' + n : 'Trust ' + n) + (why ? ' - ' + why : '')); }
function integrity(key, n) { state.integrity[key] = Math.max(0, Math.min(100, state.integrity[key] + n)); updateHUD(); }
let dlgQueue = [], dlgCb = null;
// Dialogue advances by itself: a plain line moves on once it has been
// spoken (or read, when the voice is muted or unavailable), after a short
// pause. Choice lines still wait for the player to pick an option. The
// Continue button stays as a skip: clicking it calls nextLine(), which
// cancels any pending auto-advance below, so the game never
// double-advances.
let dlgToken = 0; // invalidates a pending auto-advance when a line is skipped, a choice is picked, or the dialogue closes
let dlgTimer = null; // the pending auto-advance timer (the short pause after a line finishes)
function showDialogue(lines, cb) {
  dlgQueue = lines.slice(); dlgCb = cb || null; nextLine();
}
function nextLine() {
  // Any pending auto-advance belongs to the line being left: cancel it.
  // Skip, choice and auto-advance all funnel through here, so this one
  // spot keeps the queue from ever advancing twice for one line.
  dlgToken++;
  if (dlgTimer) { clearTimeout(dlgTimer); dlgTimer = null; }
  const box = document.getElementById('dialogue');
  if (!dlgQueue.length) { box.classList.add('hidden'); stopSpeaking(); if (dlgCb) { const f = dlgCb; dlgCb = null; f(); } return; }
  const line = dlgQueue.shift(); box.classList.remove('hidden');
  document.getElementById('dlgName').textContent = line.who;
  document.getElementById('dlgText').textContent = line.text;
  const ch = document.getElementById('dlgChoices'); ch.innerHTML = '';
  const next = document.getElementById('dlgNext');
  if (line.choices) {
    next.style.display = 'none';
    line.choices.forEach(c => {
      const b = document.createElement('button'); b.textContent = c.label;
      b.onclick = () => { if (c.effect) c.effect(); nextLine(); };
      ch.appendChild(b);
    });
    speakLine(line.who, line.text); // choice lines wait for the player, no auto-advance
  } else {
    next.style.display = 'inline-block';
    // Plain line: move on by itself once spoken (or read), after a short
    // natural pause. The token guard stops a late voice callback from
    // advancing after the player already skipped ahead.
    const myToken = dlgToken;
    speakLine(line.who, line.text, () => {
      if (myToken !== dlgToken) return;
      if (dlgTimer) clearTimeout(dlgTimer);
      dlgTimer = setTimeout(() => {
        dlgTimer = null;
        if (myToken !== dlgToken) return;
        nextLine();
      }, 500);
    });
  }
}
document.getElementById('dlgNext').onclick = nextLine;

// ---------- Procedural textures ----------
function canvasTexture(w, h, draw, rx, ry) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx || 1, ry || 1);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function speckle(ctx, w, h, n, color, alpha, maxR) {
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = Math.random() * alpha; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(Math.random() * w, Math.random() * h, 0.5 + Math.random() * (maxR || 3), 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function glowTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.45)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}
const GLOW_TEX = glowTexture();
// Shrink a sign's font until the text fits its board: the old fixed
// 52px clipped any text wider than the 512px board, so "GRAND CENTRAL -
// ENTRANCE" read as "AND CENTRAL - ENTRAN" and "RENTAL CAR - 0.05 ZAMA"
// lost both ends. Every sign drawn through this helper now fits.
function fitSignFont(ctx, text, maxWidth, startPx, weight) {
  let px = startPx;
  ctx.font = weight + px + 'px Arial';
  while (px > 12 && ctx.measureText(text).width > maxWidth) {
    px -= 2;
    ctx.font = weight + px + 'px Arial';
  }
  return px;
}
function signTexture(text, bg, fg, sub) {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = fg; ctx.textAlign = 'center';
    fitSignFont(ctx, text, w - 24, 52, 'bold ');
    ctx.fillText(text, w / 2, 62);
    if (sub) { fitSignFont(ctx, sub, w - 24, 26, ''); ctx.fillText(sub, w / 2, 102); }
    ctx.textAlign = 'left';
  });
}
// A floating text sprite (a label) from signTexture, for shop names and
// street signs. Transparent background, so only the text shows. Returns
// a THREE.Sprite; the caller sets its scale and position.
function makeTextSprite(text, color) {
  const tex = signTexture(text, 'rgba(0,0,0,0)', color || '#ffd166', '');
  return new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
}
// A building name as a real advertising board: a thin box whose front
// face carries the name on a dark board with a gold frame, mounted
// proud of the wall. The old floating text sprites (transparent
// background, always facing the camera) read as text pasted on the
// screen; a board is a physical object fixed to the building.
function boardFaceTexture(name, sub, w, h) {
  const cw = 1024, ch = Math.max(128, Math.round(1024 * h / w));
  return canvasTexture(cw, ch, (ctx, W, H) => {
    ctx.fillStyle = '#14202e'; ctx.fillRect(0, 0, W, H);
    const lw = Math.max(6, Math.round(H * 0.04));
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = lw;
    ctx.strokeRect(lw, lw, W - 2 * lw, H - 2 * lw);
    ctx.strokeStyle = 'rgba(255,209,102,0.45)'; ctx.lineWidth = Math.max(2, Math.round(H * 0.012));
    ctx.strokeRect(lw * 3, lw * 3, W - 6 * lw, H - 6 * lw);
    ctx.textAlign = 'center';
    if (sub) {
      ctx.fillStyle = '#f2e9d8';
      fitSignFont(ctx, name, W - 90, Math.round(H * 0.42), 'bold ');
      ctx.fillText(name, W / 2, H * 0.48);
      ctx.fillStyle = '#ffd166';
      fitSignFont(ctx, sub, W - 90, Math.round(H * 0.22), '');
      ctx.fillText(sub, W / 2, H * 0.82);
    } else {
      ctx.fillStyle = '#f2e9d8';
      fitSignFont(ctx, name, W - 90, Math.round(H * 0.5), 'bold ');
      ctx.fillText(name, W / 2, H * 0.62);
    }
    ctx.textAlign = 'left';
  });
}
function makeWallBoard(name, sub, w, h) {
  const g = new THREE.Group();
  const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, h + 0.24, 0.12), stdMat({ color: 0x0e141c, roughness: 0.7 }));
  back.castShadow = true; back.userData.boardPart = 'back'; g.add(back);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: boardFaceTexture(name, sub, w, h) }));
  face.position.z = 0.07; face.userData.boardPart = 'face'; g.add(face);
  g.userData.face = face; g.userData.boardName = name; g.userData.boardSub = sub || '';
  g.userData.boardW = w; g.userData.boardH = h;
  return g;
}
// The same board on two posts from the ground, for name signs with no
// wall behind them (road and area signs). The face reads from both
// sides, like a real highway sign.
function makePostBoard(name, sub, w, h, centerY) {
  const g = makeWallBoard(name, sub, w, h);
  g.userData.face.material.side = THREE.DoubleSide;
  const postLen = Math.max(0.5, centerY - h / 2);
  const postMat = stdMat({ color: 0x3a3f44, metalness: 0.6, roughness: 0.4 });
  for (const px of [-w / 2 + 0.4, w / 2 - 0.4]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, postLen, 8), postMat);
    post.position.set(px, -h / 2 - postLen / 2, 0); post.castShadow = true; post.userData.boardPart = 'post'; g.add(post);
  }
  return g;
}
// Where the arrival-lot board sits on each facade: the front face is
// z -7 and the entrance door tops out at 2.6, so the board hangs above
// the door and under the roofline. Tall facades take the full board;
// low ones take a shorter board so it never sticks past the roof.
const ARRIVAL_BOARD = {
  symposium: { w: 7.2, h: 2.0, y: 5.0 },
  windtunnel: { w: 7, h: 1.6, y: 3.6 },
  hospital: { w: 7.2, h: 2.0, y: 5.0 },
  fillingstation: { w: 7, h: 0.9, y: 3.05 },
  hotels: { w: 7.2, h: 2.0, y: 5.0 },
  airport: { w: 7, h: 1.6, y: 3.6 },
  carpark: { w: 7, h: 1.8, y: 4.6 },
  industry: { w: 7, h: 1.8, y: 4.6 },
  policestation: { w: 7, h: 1.8, y: 4.6 },
  navybarracks: { w: 7, h: 1.1, y: 3.15 },
  sensorvault: { w: 7, h: 1.1, y: 3.15 },
  clothing: { w: 7, h: 1.6, y: 4.0 },
  dealership: { w: 7, h: 1.6, y: 4.0 },
  zama: { w: 7.2, h: 2.0, y: 5.0 },
  court: { w: 7.2, h: 2.0, y: 5.0 },
  mansion: { w: 7, h: 1.6, y: 3.6 },
  safehouse: { w: 7, h: 1.6, y: 3.6 },
  default: { w: 7, h: 1.6, y: 5.1 },
};
function pressureDialTexture(label) {
  // Round cream dial face for a real pressure gauge: tick marks and
  // numbers from 0 to 100 PSI, a red zone at 80-100, and the line name
  // at the bottom. 0 sits at 7:30 and 100 at 4:30 (270 degrees of sweep),
  // matching the needle angle in updatePressureGauges.
  return canvasTexture(256, 256, (ctx, w, h) => {
    const cx = 128, cy = 128;
    const rad = d => d * Math.PI / 180;
    const tickAngle = p => rad(-135 + (p / 100) * 270); // clockwise from 12 o clock
    const arcAngle = p => tickAngle(p) - Math.PI / 2; // canvas arc is from +x
    ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.arc(cx, cy, 128, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f2ead8'; ctx.beginPath(); ctx.arc(cx, cy, 118, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#c02020'; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.arc(cx, cy, 100, arcAngle(80), arcAngle(100)); ctx.stroke();
    ctx.fillStyle = '#1a1a1a'; ctx.strokeStyle = '#1a1a1a'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (let p = 0; p <= 100; p += 5) {
      const a = tickAngle(p), major = p % 25 === 0;
      const r1 = major ? 88 : 96, r2 = 104;
      ctx.lineWidth = major ? 4 : 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.sin(a) * r1, cy - Math.cos(a) * r1);
      ctx.lineTo(cx + Math.sin(a) * r2, cy - Math.cos(a) * r2);
      ctx.stroke();
      if (major) {
        ctx.font = 'bold 34px Arial';
        ctx.fillText(String(p), cx + Math.sin(a) * 64, cy - Math.cos(a) * 64);
      }
    }
    ctx.font = 'bold 26px Arial'; ctx.fillText('PSI', cx, cy + 42);
    ctx.font = 'bold 26px Arial'; ctx.fillText(label, cx, cy + 68);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  });
}
// Live 3D pressure gauges (one per valve line). The needle and the water
// flow follow pressures[key] every frame, so the panel always shows the
// live pressure: the needle eases toward it, and the sight-glass flow
// runs fast and bright at full pressure and slow and dim when a line
// drifts down. Built once per line in buildMission1.
const pressureGauges = {};
function buildPressureGauge(v) {
  // Round gauge on the back wall, above its valve wheel: steel drum body,
  // brass rim, glass face, numbered dial, and a red needle.
  const g = new THREE.Group();
  g.position.set(v.x, 2.3, -5.8);
  mission1.add(g);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.1, 32), stdMat({ color: 0x3a3f44, metalness: 0.7, roughness: 0.4 }));
  body.rotation.x = Math.PI / 2; body.position.z = -0.03; g.add(body);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.045, 12, 40), new THREE.MeshStandardMaterial({ color: 0xb08d3e, metalness: 0.9, roughness: 0.3 }));
  rim.position.z = 0.04; g.add(rim);
  // The dial face is UNLIT (MeshBasicMaterial): the lit standard material
  // depended on the room point lights, so the gauge on the far side of
  // the panel fell into shadow and rendered almost black, with the glass
  // glare reading as a white starburst. Unlit, the cream face and the
  // numbers read at full brightness from anywhere in the room.
  const dial = new THREE.Mesh(new THREE.CircleGeometry(0.40, 40), new THREE.MeshBasicMaterial({ map: pressureDialTexture(v.label) }));
  dial.position.z = 0.02; g.add(dial);
  const glass = new THREE.Mesh(new THREE.CircleGeometry(0.40, 40), new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, roughness: 0.05, metalness: 0.1 }));
  glass.position.z = 0.06; g.add(glass);
  const needle = new THREE.Group(); needle.position.z = 0.05; g.add(needle);
  const pointer = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.34, 0.012), new THREE.MeshStandardMaterial({ color: 0xc02020, roughness: 0.4 }));
  pointer.position.y = 0.13; needle.add(pointer);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), stdMat({ color: 0x2a2a2a, metalness: 0.7, roughness: 0.4 }));
  hub.rotation.x = Math.PI / 2; hub.position.z = 0.05; g.add(hub);
  // Vertical copper pipe from the gauge down to the valve, with a glass
  // sight tube in the middle so the water inside is visible.
  const copper = new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.85, roughness: 0.35 });
  const lowerPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.5, 12), copper);
  lowerPipe.position.set(v.x, 0.8, -5.78); mission1.add(lowerPipe);
  const sight = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.10, 0.8, 12), new THREE.MeshStandardMaterial({ color: 0xcfe8ff, transparent: true, opacity: 0.22, roughness: 0.05, metalness: 0.1 }));
  sight.position.set(v.x, 1.45, -5.78); mission1.add(sight);
  const upperPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 12), copper);
  upperPipe.position.set(v.x, 1.9, -5.78); mission1.add(upperPipe);
  // Water column inside the sight glass, and the moving flow beads.
  const waterMat = new THREE.MeshBasicMaterial({ color: 0x2f9fe8, transparent: true, opacity: 0.5 });
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 10), waterMat);
  column.position.set(v.x, 1.45, -5.78); mission1.add(column);
  const flowMat = new THREE.MeshBasicMaterial({ color: 0x7ac7f0, transparent: true, opacity: 0.6 });
  const flow = [];
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), flowMat);
    s.position.set(v.x, 1.1, -5.78); mission1.add(s); flow.push(s);
  }
  // Live digital readout beside the dial: a dark panel with the PSI
  // number, redrawn from a canvas texture whenever the shown pressure
  // changes by 1. Unlit, so it reads from anywhere in the room.
  const readoutCanvas = document.createElement('canvas');
  readoutCanvas.width = 256; readoutCanvas.height = 96;
  const readoutCtx = readoutCanvas.getContext('2d');
  const readoutTex = new THREE.CanvasTexture(readoutCanvas);
  readoutTex.colorSpace = THREE.SRGBColorSpace;
  const readoutPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.22), new THREE.MeshBasicMaterial({ map: readoutTex }));
  readoutPanel.position.set(0.68, 0, 0.03); g.add(readoutPanel);
  const readout = { canvas: readoutCanvas, ctx: readoutCtx, tex: readoutTex };
  drawGaugeReadout({ readout, lastPsi: 60 }, 60);
  return { needle, shown: 60, last: 60, spin: 0, angle: 0, wheel: null, spokes: [], flow, flowMat, waterMat, column, readout, lastPsi: 60 };
}
// Redraws one gauge's digital readout: big digits, green at or above the
// 70 PSI target, amber below it, red when a line is nearly dry.
function drawGaugeReadout(rec, psi) {
  const { ctx, tex } = rec.readout;
  ctx.fillStyle = '#0d0d0d'; ctx.fillRect(0, 0, 256, 96);
  ctx.strokeStyle = '#3a3a3a'; ctx.lineWidth = 4; ctx.strokeRect(2, 2, 252, 92);
  ctx.fillStyle = psi >= 70 ? '#2aff7a' : psi >= 40 ? '#ffb020' : '#ff4444';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 52px Arial';
  ctx.fillText(psi + ' PSI', 128, 50);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  tex.needsUpdate = true;
}
function updatePressureGauges(dt, t) {
  for (const k of Object.keys(pressureGauges)) {
    const rec = pressureGauges[k];
    if (!rec || !rec.needle) continue;
    const target = pressures[k];
    // The needle eases toward the live pressure instead of snapping.
    rec.shown += (target - rec.shown) * Math.min(1, dt * 4);
    rec.needle.rotation.z = (135 - (rec.shown / 100) * 270) * Math.PI / 180;
    // Live digital readout: redraw when the shown PSI changes by 1, so
    // the number follows a valve turn at once and a sabotage drop as it
    // happens.
    const psi = Math.round(rec.shown);
    if (rec.readout && psi !== rec.lastPsi) { rec.lastPsi = psi; drawGaugeReadout(rec, psi); }
    // Sight-glass water column: its HEIGHT follows the pressure, so a
    // dropping line is visible as the water level falling. The bottom
    // stays at the base of the tube (y 1.06) while the top rises and
    // falls: tall near the top of the tube at 100, a stub at the bottom
    // at 0. The flow beads travel inside the water column, not above it.
    if (rec.column) {
      const frac = Math.max(0.02, rec.shown / 100);
      rec.column.scale.y = frac;
      rec.column.position.y = 1.06 + 0.39 * frac;
    }
    // The wheel turns when its valve is turned (pressure changes either
    // way: up by the player, down by the sabotage overcorrection).
    if (target !== rec.last) rec.spin += (target - rec.last) * 0.12;
    rec.last = target;
    rec.spin *= Math.pow(0.4, dt);
    rec.angle += rec.spin * dt;
    if (rec.wheel) rec.wheel.rotation.z = rec.angle;
    for (let i = 0; i < rec.spokes.length; i++) rec.spokes[i].rotation.z = i * Math.PI / 3 + rec.angle;
    // Water flow in the sight glass: fast and bright at full pressure,
    // slow and dim when the line drifts down.
    const speed = 0.12 + (rec.shown / 100) * 0.5; // cycles per second
    if (rec.flowMat) rec.flowMat.opacity = 0.3 + (rec.shown / 100) * 0.7;
    if (rec.waterMat) rec.waterMat.opacity = 0.25 + (rec.shown / 100) * 0.55;
    for (let i = 0; i < rec.flow.length; i++) {
      const s = rec.flow[i];
      const ph = (i / rec.flow.length + t * speed) % 1;
      s.position.y = 1.08 + ph * 0.74 * Math.max(0.05, rec.shown / 100);
    }
  }
}

// ---------- Renderer / scene ----------
// Renderer and canvas are shared with the other acts (see core.js): one
// WebGL context for the whole single-page game. This act sets only its
// own exposure on the shared renderer.
renderer.toneMappingExposure = 1.0;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1218);
scene.fog = new THREE.FogExp2(0x0a1218, 0.02);
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 200);
camera.position.set(0, 1.7, 8);
const ambient = new THREE.AmbientLight(0xbfc8d4, 0.5); scene.add(ambient);
const hemi = new THREE.HemisphereLight(0x9db8d4, 0x2a2418, 0.5); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d8, 1.6); sun.position.set(12, 20, 8);
sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); scene.add(sun);
const moon = new THREE.DirectionalLight(0x8fa8ff, 0.0); moon.position.set(-10, 18, -6); scene.add(moon);
// One real warm street light that rides over the player at dusk and
// night. The lamp props themselves only fake their glow (a real
// point light on every one of the dozens of lamps would sink a
// phone GPU), so this single light does the actual illuminating of
// the street, plaza and people around him, wherever he is outdoors:
// Queensboro Plaza, Astoria, the trek, the drives. Intensity is set
// by setTimeOfDay; position follows the camera each frame.
const nightLight = new THREE.PointLight(0xffd9a0, 0, 34, 2);
nightLight.position.set(0, 6.5, 0); scene.add(nightLight);
function stdMat(opts) { return new THREE.MeshStandardMaterial(Object.assign({ roughness: 0.8, metalness: 0.05 }, opts)); }
function box(parent, w, h, d, color, x, y, z, name, matOpts) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), matOpts ? stdMat(matOpts) : stdMat({ color }));
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  if (name) { m.name = name; m.userData.clickable = true; }
  parent.add(m); return m;
}
function blobShadow(parent, x, z, sx, sz, opacity) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: GLOW_TEX, color: 0x000000, transparent: true, opacity: opacity || 0.5, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.06, z); m.scale.set(sx, sz, 1); parent.add(m); return m;
}
// Mission groups: only one visible at a time.
const mission1 = new THREE.Group(); scene.add(mission1);
// Rondout station sits 300 m south of the water facility in its own
// sub-group, so from the platform the facility is beyond the camera
// far plane (200) and cannot be seen: the rental drive is a real
// drive, not a walk across a shared field. Station geometry is built
// in local coordinates and shifted by this offset.
const STATION_DZ = 300;
const stationGroup = new THREE.Group(); stationGroup.position.z = STATION_DZ; mission1.add(stationGroup);
const mission2 = new THREE.Group(); scene.add(mission2); mission2.visible = false;
const mission3 = new THREE.Group(); scene.add(mission3); mission3.visible = false;
// Camera bounds per mission (x/z clamp + default view).
const VIEWS = {
  1: { pos: [0, 1.7, 8], yaw: 0, x: [-8, 11.5], z: [-6, 14] },
  2: { pos: [0, 1.7, 9], yaw: 0, x: [-9, 9], z: [-6, 12] },
  3: { pos: [0, 2.2, 10], yaw: 0, x: [-1.2, 1.2], z: [-14, 12] }
};
let camBounds = VIEWS[1];
// Act II arrival: the player steps off the train at Rondout station,
// 300 m south of the water facility (see STATION_DZ), and takes the
// rental car before Mission 1 starts. The platform is at the south
// end of the station ground (local z 11 to 13.6), so the arrival
// spawn faces the train (yaw PI looks south, +z) and the trigger
// line is local z 7 on the dirt track. World positions add
// STATION_DZ to the local station coordinates.
const ARRIVAL_VIEW = { pos: [-3.9, 1.7, 312.3], yaw: Math.PI };
// Camera bounds while he is at the station, before Mission 1 starts:
// VIEWS[1] shifted by STATION_DZ (platform world z 311 to 313.6, the
// rental car at world z 309, the track bed at 315.3 just outside).
const STATION_VIEW = { pos: ARRIVAL_VIEW.pos, yaw: Math.PI, x: [-8, 11.5], z: [294, 314] };
let arrivalDone = false; // true once the player has walked off the platform
let mission1Started = false; // true once startMission1 has run
// The rental car at Rondout station: a plain sedan he rents for 0.05 ZAMA
// and drives to the water facility. The mission briefing starts only
// after that drive.
let stationRental = null; // { group, hit, label } built at the station, removed on take
let stationRentalBox = null; // the rental car's collider box in mission1Colliders, removed with the car
let rentalTaken = false; // true once he has taken the rental car (a record, not a limit: a rental is paid per take, as many times as he takes it)
let arrivedByRental = false; // the rental drive just ended; park the rental at the facility
let travelRental = false; // the drive in progress is the rental car, not his own car
let rentalExtraCar = null; // his own car in the second bay while the rental takes the first
let rentalToastAt = -10; // throttle for the walk-up rental toast
let takeRentalBtnEl = null;
// The dam the water is piped from: the concrete wall stands on the west
// side at x -14, and the roar of its spillway is the Mission 1 ambient.
// DAM_X/DAM_Z is the roar source point for the distance level.
const DAM_X = -14, DAM_Z = 0, DAM_WATER_Y = 7.6;
let lastDamLevel = -1; // last roar level sent to setAmbientLevel
// ---------- Parking: a marked bay at each mission, where the player's car sits ----------
// The player drives to a destination and the car pulls into a real parking
// space there, it does not stop on the highway and vanish. Each mission
// has one marked lot (paved pad, white bay lines, a P sign, a curb): the
// lot in front of the skyscraper lobby (Mission 1), the lot in the
// substation yard forecourt (Mission 2), and the lot by a small garden
// beside the bridge approach (Mission 3). The player's equipped car is
// parked in the lot whenever the mission is active, on drive arrival and
// on any other entry, so the scene is consistent. No rooftop ramp: there
// is no drivable ramp to a roof, so front-of-building and garden cover
// the brief.
// PARKING[mission]: cx/cz is the lot centre, carX/carZ is the player's
// bay (one of the two bays), carRotY faces the car at the building (-z is
// north, toward the lobby / control room / bridge), driveSpawn is where
// the player stands after getting out on a drive arrival (null means the
// normal mission spawn is used).
const PARKING = {
  // driveSpawn west of the rental, not between the two cars: the
  // rental parks at carX 6.9 and his own car beside it at cx + 1.4
  // (9.7), so the old spots on the centre line (x 8.3) put him in
  // the 0.9 m gap between them - first inside the overlap of the
  // two car colliders with WASD dead, then at the gap's south end
  // still reading as wedged between the cars with the door open
  // into the gap. West of the rental (x 5.2, clear of its west
  // face at 5.98 by more than his radius) is open ground with a
  // straight walk north to the facility door.
  1: { cx: 8.3, cz: 4.25, carX: 6.9, carZ: 4.25, carRotY: Math.PI, driveSpawn: { x: 5.2, z: 5.6, yaw: 0 } },
  // Mission 2 lot: cz is 7.0, not 9.0. The seated camera sits about 4.2 m
  // behind the parked car, and at cz 9.0 it landed south of the yard's
  // south fence (z 12), looking through the fence into a dark yard with
  // no lot, building or guards in view. At cz 7.0 the camera lands at z
  // about 11.2, inside the yard.
  2: { cx: -5.7, cz: 7.0, carX: -4.3, carZ: 7.0, carRotY: Math.PI, driveSpawn: { x: -1.8, z: 7.0, yaw: 0 } },
  3: { cx: 6.0, cz: 11.85, carX: 4.6, carZ: 11.85, carRotY: Math.PI, driveSpawn: null }
};
let arrivedByDrive = false; // true while the mission start that follows a drive runs
const parkedCars = {}; // mission number -> parked car group in that mission's scene
// Where the player's car is parked, by place key: a mission place
// (reservoir / substation / bridge, set by parkPlayerCar) or the
// destination of a drive arrival (set by arriveAt / showArrivalBeat).
// lotCarPlaceKey is the place whose car waits in the shared arrival
// lot; atParkedLot is true while the player stands in that lot beside
// his car after coming out of an interior (the return beat).
let parkedPlaceKey = null;
let lotCarPlaceKey = null;
let atParkedLot = false;
// Real Astoria (OpenStreetMap proof of concept): its own scene group,
// built once from the real OSM data and shown when the player drives
// to Real Astoria. astoriaActive is true while he is walking or parked
// there; the colliders are the real building boxes, and the bounds are
// the real clip. The procedural city is untouched; this sits beside it.
let astoriaGroup = null, astoriaColliders = [], astoriaBounds = null, astoriaActive = false;
let astoriaCarBox = null; // the Astoria car at the kerb, a collider box in astoriaColliders while the car is there
let astoriaSpawn = null, astoriaCarSpot = null;
// Parked-car colliders for the mission lots (solid-world rule): the
// player's own car in its bay is solid, so he walks around it, not
// through it. Sedan footprint shrunk 0.1 a side like the trek cars:
// half width 0.825, half length 2.1 around the bay centre. The cars
// face north (carRotY PI), so length stays along z. setParkedLotColliders
// replaces the mission's previous boxes instead of appending, because
// parkPlayerCar rebuilds the car on every mission start (and the
// rental arrival parks two cars where a normal start parks one).
const parkedLotBoxes = {}; // mission -> box objects now in that mission's collider list
function parkedSedanRect(x, z) { return [x - 0.825, z - 2.1, x + 0.825, z + 2.1]; }
// Axis-aligned box around a car of half length 2.1 and half width
// 0.825, at any yaw: the box is the car's real footprint, so a car
// parked at an angle still blocks the player on foot. parkedSedanRect
// is the north-facing special case of this. Returns a collider object
// ({x0, z0, x1, z1}), the shape addBoxCollider makes.
function carBoxAt(x, z, yaw) {
  const c = Math.abs(Math.cos(yaw || 0)), s = Math.abs(Math.sin(yaw || 0));
  const hx = 2.1 * s + 0.825 * c, hz = 2.1 * c + 0.825 * s;
  return { x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz };
}
function setParkedLotColliders(mission, rects) {
  const list = mission === 1 ? mission1Colliders : mission === 2 ? mission2Colliders : mission3Colliders;
  const old = parkedLotBoxes[mission] || [];
  for (const b of old) { const i = list.indexOf(b); if (i >= 0) list.splice(i, 1); }
  const fresh = [];
  for (const r of rects) {
    addBoxCollider(list, r[0], r[1], r[2], r[3]);
    fresh.push(list[list.length - 1]);
  }
  parkedLotBoxes[mission] = fresh;
}
function disposeCarGroup(g) {
  if (!g) return;
  try { if (g.parent) g.parent.remove(g); } catch (e) { /* ignore */ }
  try {
    g.traverse(m => {
      try { if (m.geometry) m.geometry.dispose(); } catch (e) { /* ignore */ }
      try {
        const mats = Array.isArray(m.material) ? m.material : (m.material ? [m.material] : []);
        for (const mm of mats) { try { mm.dispose(); } catch (e) { /* ignore */ } }
      } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }
}
// A two-bay lot: paved pad, white bay lines, a low curb along the back,
// and a P sign on a post at the head of the player's bay. The bays run
// north-south and the cars face north (-z), at the building. carX is the
// centre of the player's bay. signRotY faces the sign at the player:
// south (0) for Missions 1 and 2, west (-PI/2) for Mission 3, where the
// player stands on the deck to the west of the lot.
function buildParkingLot(parent, cx, cz, carX, signRotY) {
  // Lighter than the yard ground (0x3a3f42) so the pad reads as a
  // marked lot at dusk instead of blending into the dirt around it.
  const asphalt = stdMat({ color: 0x4a4e54, roughness: 0.95 });
  const pad = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.06, 5.7), asphalt);
  pad.position.set(cx, 0.03, cz); pad.receiveShadow = true; parent.add(pad);
  // White bay lines: west edge, centre divider, east edge, all running
  // north-south, so the two bays read as marked spaces.
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 });
  for (const lx of [cx - 2.8, cx, cx + 2.8]) {
    const line = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.02, 5.7), lineMat);
    line.position.set(lx, 0.07, cz); parent.add(line);
  }
  // Low concrete curb along the back (north) edge of the lot.
  const curb = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.16, 0.3), stdMat({ color: 0x8a8a86, roughness: 0.95 }));
  curb.position.set(cx, 0.08, cz - 2.7); curb.castShadow = true; parent.add(curb);
  // P sign on a post at the head of the player's bay, facing south.
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8), stdMat({ color: 0x6a747a, metalness: 0.7, roughness: 0.4 }));
  post.position.set(carX, 1.1, cz - 2.55); post.castShadow = true; parent.add(post);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.3), new THREE.MeshBasicMaterial({ map: signTexture('P', '#1a4a8a', '#ffffff', 'PARKING') }));
  sign.position.set(carX, 2.45, cz - 2.55); sign.rotation.y = signRotY || 0; parent.add(sign);
}
// A small garden beside the Mission 3 lot: an approach apron under the
// lot and garden (the bridge has no ground plane, only the deck, so the
// lot would float without it), a lawn, a hedge, two trees, a bench and
// bushes, so the bridge approach reads as a planted place, not bare deck.
function buildBridgeGarden(parent) {
  const apron = new THREE.Mesh(new THREE.BoxGeometry(12, 0.4, 10), stdMat({ color: 0x5a5e60, roughness: 0.95 }));
  apron.position.set(8, -0.2, 11.75); apron.receiveShadow = true; parent.add(apron);
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 6.8), stdMat({ color: 0x4a6a34, roughness: 1 }));
  lawn.rotation.x = -Math.PI / 2; lawn.position.set(11.1, 0.02, 11.75); lawn.receiveShadow = true; parent.add(lawn);
  const hedge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 6.8), stdMat({ color: 0x2e5a2a, roughness: 1 }));
  hedge.position.set(13.0, 0.35, 11.75); hedge.castShadow = true; parent.add(hedge);
  for (const [tx, tz] of [[10.2, 9.5], [12.2, 14.0]]) {
    try {
      const tree = makeStreetTree();
      tree.position.set(tx, 0, tz); parent.add(tree);
    } catch (e) { /* tree is decoration */ }
  }
  const benchSeat = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 0.45), stdMat({ color: 0x6a4a30, roughness: 0.9 }));
  benchSeat.position.set(10.5, 0.5, 12.8); parent.add(benchSeat);
  const benchBack = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.45, 0.08), stdMat({ color: 0x6a4a30, roughness: 0.9 }));
  benchBack.position.set(10.5, 0.75, 13.0); parent.add(benchBack);
  for (const [bx, bz] of [[9.6, 14.2], [12.4, 9.0]]) {
    const bush = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), stdMat({ color: 0x3a6a2e, roughness: 1 }));
    bush.position.set(bx, 0.4, bz); bush.castShadow = true; parent.add(bush);
  }
}
// Park the player's equipped car in a mission's lot. Rebuilds it each
// time the mission starts, so a car bought since the last visit shows up
// and the colour and model are always the equipped ones. The parked car
// lives in the mission's group, so it stays visible while the mission
// runs and hides with the group when another mission starts. It is a
// separate car from the drive car in travelGroup, which the drive
// disposes on its own.
function parkPlayerCar(mission) {
  const p = PARKING[mission];
  if (!p) return;
  // The car now waits at this mission's lot: the next drive leaves
  // from here (see the map Drive handler).
  parkedPlaceKey = MISSION_PLACE[mission];
  const group = mission === 1 ? mission1 : mission === 2 ? mission2 : mission3;
  // He drove in and parked it himself: adopt his car, already in the
  // lot in the marked bay, instead of rebuilding a fresh one there.
  // The car stays exactly where he parked it, so the colliders use
  // its real position, not the bay centre.
  if (lotEntryParkedCar && lotEntryParkedCar.car && lotEntryParkedCar.mission === mission) {
    const adopted = lotEntryParkedCar.car;
    lotEntryParkedCar = null;
    if (parkedCars[mission] && parkedCars[mission] !== adopted) { try { disposeCarGroup(parkedCars[mission]); } catch (e) { /* ignore */ } }
    parkedCars[mission] = adopted;
    if (mission === 1 && arrivedByRental) {
      arrivedByRental = false;
      // The rental he drove is already in the first bay; only his own
      // car is built fresh, in the second bay, as before.
      try { disposeCarGroup(rentalExtraCar); } catch (e) { /* ignore */ }
      rentalExtraCar = null;
      let own = null;
      try { own = buildPlayerCar(); } catch (e) { own = null; }
      if (own) {
        own.rotation.y = p.carRotY;
        own.position.set(p.cx + 1.4, 0, p.carZ);
        group.add(own);
        rentalExtraCar = own;
      }
      setParkedLotColliders(1, [parkedSedanRect(adopted.position.x, adopted.position.z), parkedSedanRect(p.cx + 1.4, p.carZ)]);
      return;
    }
    setParkedLotColliders(mission, [parkedSedanRect(adopted.position.x, adopted.position.z)]);
    return;
  }
  // Rental arrival at the facility: the rental parks in the player's bay
  // and his own car takes the second bay, so seatIfDrove seats him in
  // the car he drove. Consumes the flag here, before seating.
  if (mission === 1 && arrivedByRental) {
    arrivedByRental = false;
    try { disposeCarGroup(parkedCars[1]); } catch (e) { /* ignore */ }
    parkedCars[1] = null;
    try { disposeCarGroup(rentalExtraCar); } catch (e) { /* ignore */ }
    rentalExtraCar = null;
    let rental = null;
    try { rental = buildRentalCar(); } catch (e) { rental = null; }
    if (rental) {
      rental.rotation.y = p.carRotY;
      rental.position.set(p.carX, 0, p.carZ);
      group.add(rental);
      parkedCars[1] = rental;
    }
    let own = null;
    try { own = buildPlayerCar(); } catch (e) { own = null; }
    if (own) {
      own.rotation.y = p.carRotY;
      own.position.set(p.cx + 1.4, 0, p.carZ);
      group.add(own);
      rentalExtraCar = own;
    }
    setParkedLotColliders(1, [parkedSedanRect(p.carX, p.carZ), parkedSedanRect(p.cx + 1.4, p.carZ)]);
    return;
  }
  try { disposeCarGroup(parkedCars[mission]); } catch (e) { /* ignore */ }
  parkedCars[mission] = null;
  let car = null;
  try { car = buildPlayerCar(); } catch (e) { car = null; }
  if (!car) return;
  car.rotation.y = p.carRotY;
  car.position.set(p.carX, 0, p.carZ);
  group.add(car);
  parkedCars[mission] = car;
  setParkedLotColliders(mission, [parkedSedanRect(p.carX, p.carZ)]);
}
// After a drive arrival, stand the player beside the parked car instead
// of at the default mission spawn, so he has just got out of the car.
// Mission 1 uses this for the rental drive from Rondout station, and
// Mission 2 for a drive to the substation. Mission 3 has no drive
// spawn: it is reached on foot or by a drive the deck bounds cannot
// hold (the deck is 2.4 m wide), so it keeps its normal spawn and the
// car is simply parked in the lot. Consumes the arrivedByDrive flag.
function applyDriveSpawn(mission) {
  const p = PARKING[mission];
  if (!arrivedByDrive || !p || !p.driveSpawn) { arrivedByDrive = false; return; }
  arrivedByDrive = false;
  camera.position.set(p.driveSpawn.x, VIEWS[mission].pos[1], p.driveSpawn.z);
  // Sync the stored ground position, or the next frame's
  // beginPlayerFrame snaps the player back to his pre-drive spot.
  try { setPlayerPos(p.driveSpawn.x, p.driveSpawn.z); } catch (e) { /* ignore */ }
  state.yaw = p.driveSpawn.yaw; state.pitch = 0; camBounds = VIEWS[mission];
}
// ---------- Open the car door and step outside ----------
// When the player drives to a destination and the car is parked, he does
// not teleport beside it: he starts seated in the parked car with the
// door closed, and steps out by opening the driver's door. The door is a
// real door on the car (a panel with a window and a handle, hinged at its
// front edge, swinging outward), clickable in 3D, and there is also an
// on-screen Get out button while he is seated, so he can never get stuck
// in the car. The door swings open as he steps out, waits a beat, then
// swings shut by itself: a parked car never sits with its door hanging
// open, and the door ends up fully closed, never left ajar.
// parkedSeat is null when the player is on foot; while he is seated in a
// parked car it holds the car, the door, the place he ends up standing,
// and the callback to run once he is out (for an arrival beat, the
// destination action; for a mission, null - the mission just continues).
let parkedSeat = null;
let parkedSeatActive = false;
let doorSwing = null; // { group, t, phase } while a car door is swinging: 'open', then a short 'hold', then 'close' back to shut
let getOutBtnEl = null;
let getOutCbTimer = null; // delayed destination action after stepping out (see getOutOfParkedCar)
function showGetOutButton() {
  if (!getOutBtnEl) {
    getOutBtnEl = document.createElement('div');
    getOutBtnEl.id = 'getOutBtn';
    getOutBtnEl.innerHTML = '<button type="button" id="getOutBtnInner" style="padding:14px 26px;font-size:17px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:10px;cursor:pointer;box-shadow:0 2px 12px rgba(0,0,0,0.5);">Get out of the car</button>';
    getOutBtnEl.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:56;text-align:center;pointer-events:auto;';
    document.body.appendChild(getOutBtnEl);
    const inner = document.getElementById('getOutBtnInner');
    // Answer both the click and the raw pointerup: a real press that
    // drifts a few pixels before release can lose its click event, and
    // a lost click here left the player seated with every other input
    // (WASD, drags, Reset, C) ignored by the seated camera branch.
    // getOutOfParkedCar no-ops when not seated, so double-firing is safe.
    inner.onclick = () => { getOutOfParkedCar(); };
    inner.addEventListener('pointerup', () => { getOutOfParkedCar(); });
  }
  getOutBtnEl.style.display = 'block';
}
function hideGetOutButton() { if (getOutBtnEl) getOutBtnEl.style.display = 'none'; }
// A real driver's door on a parked car, built from the car's own
// parts so it fits the bodywork flush: paint and glass cloned from
// the car, edges and body-side plane from the painted door outline,
// window frame aligned with the cabin glass and pillars, hinged at
// its front edge on the driver's side (local -x, where the driver
// sits). Returns the hinge group, the panel and a generous
// invisible hit box around the door for easy tapping.
// Shut every driver door hinge on a car and cancel any swing on it.
// Driving always starts and stays with the door fully closed: a swing
// left over from an earlier get-out (the travel and lot-entry frame
// branches never advanced it, so it could freeze open) must never
// hang open on the road.
function closeCarDoors(car) {
  if (!car) return;
  for (const c of [...(car.children || [])]) {
    if (c && c.name === 'carDoorHinge') { try { c.rotation.y = 0; } catch (e) { /* ignore */ } }
  }
  if (doorSwing && doorSwing.group && doorSwing.group.parent === car) doorSwing = null;
}
function buildCarDoor(car) {
  // One door per car: an earlier seat on this same car left its hinge
  // behind, and a second door built beside it (sized from a bounding
  // box that included the old, possibly open, door) could sit ajar
  // or floating off the body. Remove the old hinges first.
  for (const c of [...(car.children || [])]) {
    if (c && c.name === 'carDoorHinge') { try { car.remove(c); } catch (e) { /* ignore */ } }
  }
  if (doorSwing && doorSwing.group && doorSwing.group.parent === car) doorSwing = null;
  // The door is part of the car, not a panel added on top of it (user
  // 2026-12-13: "you added a door that doesn't fit with the car").
  // The old door was sized from the whole-car bounding box, mirrors
  // included, so it floated about 16 cm proud of the body side with
  // its own dark glass strip and a second handle. This door is built
  // from the car's own parts instead: the painted door outline the
  // car already wears gives the door's edges and the flush body-side
  // plane, the roof gives the exact paint material, and the cabin
  // side glass gives the glass plane, height and material. The
  // static outline, handle and chrome strip segment on the driver's
  // side are replaced by the real door, so closed it sits flush in
  // the bodywork and open it leaves a real opening.
  const kids = [...(car.children || [])];
  const params = m => (m && m.geometry && m.geometry.parameters) || {};
  const outlines = kids.filter(c => c.name === 'carDoorOutline' && c.position.x < 0);
  const vertEdges = outlines.filter(c => (params(c).depth || 1) < 0.05);
  const sideGlass = kids.find(c => c.name === 'carGlass' && c.position.x < 0 && (params(c).width || 1) < 0.05);
  const roof = kids.find(c => c.name === 'carRoof');
  const pillars = kids.filter(c => c.name === 'carPillar' && c.position.x < 0);
  const aPillar = pillars.length ? pillars.reduce((a, b) => (b.position.z > a.position.z ? b : a)) : null;
  const strip = kids.find(c => !c.name && c.position.x < 0 && Math.abs((params(c).height || 0) - 0.05) < 0.01 && (params(c).depth || 0) > 2);
  let frontZ = 0.76, rearZ = -0.34, flushX = 0.94;
  if (vertEdges.length >= 2) {
    const zs = vertEdges.map(c => c.position.z);
    frontZ = Math.max(...zs); rearZ = Math.min(...zs);
    flushX = Math.abs(vertEdges[0].position.x) + 0.002;
  } else if (car.children[0] && car.children[0].isGroup) {
    // The real M4 model car has no painted outline to measure: take
    // the body side from the model itself, mirrors excluded (they
    // are added outside the model group).
    try {
      const mb = new THREE.Box3().setFromObject(car.children[0]);
      flushX = Math.max(0.8, Math.abs(mb.min.x) - 0.02);
    } catch (e) { /* keep the default plane */ }
  }
  const glassX = sideGlass ? Math.abs(sideGlass.position.x) : flushX - 0.15;
  const glassH = sideGlass ? params(sideGlass).height : 0.44;
  const glassTop = sideGlass ? sideGlass.position.y + glassH / 2 : 1.33;
  const glassBottom = sideGlass ? sideGlass.position.y - glassH / 2 : 0.89;
  const beltY = glassBottom - 0.01;
  const doorLen = frontZ - rearZ;
  const bottomY = 0.36;
  // Exact paint and glass from the car itself, so the door matches
  // the body in colour, gloss and tint in every light.
  let paintMat = null;
  if (roof && roof.material && roof.material.clone) paintMat = roof.material.clone();
  if (!paintMat && aPillar && aPillar.material && aPillar.material.clone) paintMat = aPillar.material.clone();
  if (!paintMat) {
    // Model car: the paint is the clearcoat physical material on the
    // body meshes.
    car.traverse(o => {
      if (!paintMat && o.isMesh && o.material && o.material.isMeshPhysicalMaterial && o.material.clearcoat > 0) paintMat = o.material.clone();
    });
  }
  if (!paintMat) {
    let paint = 0x9aa5ad;
    try { const def = getEquippedCarDef(); if (def && def.color) paint = new THREE.Color(def.color).getHex(); } catch (e) { /* default paint */ }
    paintMat = new THREE.MeshPhysicalMaterial({ color: paint, metalness: 0.65, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.12 });
  }
  const glassMat = (sideGlass && sideGlass.material && sideGlass.material.clone)
    ? sideGlass.material.clone()
    : new THREE.MeshStandardMaterial({ color: 0x8fb8cc, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xc8ccd0, roughness: 0.25, metalness: 0.9 });
  const seamMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.7, metalness: 0.2 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x2e3947, roughness: 0.88, metalness: 0.05 });
  // Replace the static driver's-side dressing with the real door,
  // once per car: hide the painted outline and handle, split the
  // side glass so the front segment belongs to the door and the
  // rear segment stays, split the chrome strip around the door,
  // and move the B pillars to the door's rear edge, where a real
  // B pillar stands (they sat mid-door).
  if (!car.userData.doorFitted) {
    car.userData.doorFitted = true;
    for (const c of kids) {
      if (c.position.x < 0 && (c.name === 'carDoorOutline' || c.name === 'carDoorHandle')) c.visible = false;
      if (c.name === 'carPillar' && Math.abs(c.position.z) < 0.2) c.position.z = rearZ;
    }
    if (sideGlass) {
      const p = params(sideGlass);
      const rearGlassZ = sideGlass.position.z - p.depth / 2;
      const splitZ = rearZ - 0.04;
      const rearLen = Math.max(0.1, splitZ - rearGlassZ);
      sideGlass.scale.z = rearLen / p.depth;
      sideGlass.position.z = rearGlassZ + rearLen / 2;
    }
    if (strip) {
      const p = params(strip);
      const stripFront = strip.position.z + p.depth / 2;
      const stripRear = strip.position.z - p.depth / 2;
      strip.visible = false;
      for (const [z0, z1] of [[stripRear, rearZ - 0.01], [frontZ + 0.01, stripFront]]) {
        if (z1 - z0 < 0.05) continue;
        const seg = new THREE.Mesh(new THREE.BoxGeometry(p.width, p.height, z1 - z0), strip.material);
        seg.name = 'carDoorStripSeg';
        seg.position.set(strip.position.x, strip.position.y, (z0 + z1) / 2);
        car.add(seg);
      }
    }
  }
  const hinge = new THREE.Group();
  hinge.position.set(0, 0, frontZ);
  hinge.name = 'carDoorHinge';
  const add = (w, h, d, x, y, z, mat, name, rx) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z - frontZ);
    if (rx) m.rotation.x = rx;
    m.castShadow = true;
    if (name) m.name = name;
    hinge.add(m);
    return m;
  };
  // Lower door panel: outer face flush with the body side, thickness
  // mostly inside the body, top at the beltline under the glass.
  const panel = add(0.04, beltY - bottomY, doorLen, -(flushX - 0.02), (beltY + bottomY) / 2, (frontZ + rearZ) / 2, paintMat, 'carDoor');
  panel.userData.clickable = true;
  
  // Shoulder ledge from the panel top in to the window frame, so the
  // door top steps in to the glass plane like a real door.
  add(flushX - glassX + 0.02, 0.03, doorLen - 0.03, -(flushX + glassX) / 2, beltY + 0.012, (frontZ + rearZ) / 2, paintMat, 'carDoorShoulder');
  // Window frame in body colour: rear post over the B pillar, top
  // rail under the roof rail, slanted front post following the
  // A pillar slope.
  const frameH = glassTop - beltY;
  add(0.05, frameH + 0.04, 0.07, -glassX, beltY + frameH / 2, rearZ + 0.035, paintMat, 'carDoorFrame');
  add(0.12, 0.05, doorLen - 0.24, -(glassX - 0.03), glassTop + 0.02, (frontZ + rearZ) / 2 - 0.06, paintMat, 'carDoorFrame');
  const postLen = frameH + 0.1;
  const post = add(0.05, postLen, 0.07, -glassX, beltY + frameH / 2, frontZ - 0.14, paintMat, 'carDoorFrame', -0.42);
  post.castShadow = true;
  // Door glass in the cabin glass plane, top edge sheared back to
  // follow the slanted front post.
  const glassGeo = new THREE.BoxGeometry(0.03, frameH - 0.03, doorLen - 0.2);
  const gp = glassGeo.attributes.position;
  for (let i = 0; i < gp.count; i++) {
    const y = gp.getY(i);
    if (gp.getZ(i) > 0) gp.setZ(i, gp.getZ(i) - (y + (frameH - 0.03) / 2) * 0.36);
  }
  glassGeo.computeVertexNormals();
  const doorGlass = new THREE.Mesh(glassGeo, glassMat);
  doorGlass.name = 'carDoorGlass';
  doorGlass.position.set(-(glassX + 0.001), beltY + frameH / 2, (frontZ + rearZ) / 2 - frontZ);
  hinge.add(doorGlass);
  // Panel seam lines on the flush outer face, so the closed door
  // reads as a door in the bodywork, not a blank side.
  add(0.006, beltY - bottomY - 0.02, 0.014, -(flushX + 0.001), (beltY + bottomY) / 2, frontZ - 0.008, seamMat, 'carDoorSeam');
  add(0.006, beltY - bottomY - 0.02, 0.014, -(flushX + 0.001), (beltY + bottomY) / 2, rearZ + 0.008, seamMat, 'carDoorSeam');
  add(0.006, 0.014, doorLen - 0.02, -(flushX + 0.001), bottomY + 0.01, (frontZ + rearZ) / 2, seamMat, 'carDoorSeam');
  // Chrome strip segment on the door, level with the body strip, so
  // the strip runs unbroken along the closed car.
  if (strip) add(0.02, 0.05, doorLen - 0.02, -(flushX + 0.004), strip.position.y, (frontZ + rearZ) / 2, strip.material, 'carDoorStrip');
  // Handle at hand height just under the beltline, near the rear
  // edge, sitting on the flush face.
  const handle = add(0.035, 0.045, 0.2, -(flushX + 0.012), beltY - 0.13, rearZ + 0.18, chromeMat, 'carDoorHandleMoving');
  handle.userData.clickable = true;
  // Inner trim panel and pull, seen when the door is open.
  add(0.015, beltY - bottomY - 0.1, doorLen - 0.12, -(flushX - 0.048), (beltY + bottomY) / 2, (frontZ + rearZ) / 2, trimMat, 'carDoorTrim');
  add(0.03, 0.04, 0.18, -(flushX - 0.07), beltY - 0.16, rearZ + 0.2, chromeMat, 'carDoorInnerHandle');
  // Generous invisible hit box around the whole door, so a tap on the
  // door (or just beside it) opens it instead of missing.
  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.7, doorLen + 0.4), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.set(-flushX, 0.95, (frontZ + rearZ) / 2 - frontZ);
  hit.name = 'carDoor'; hit.userData.clickable = true;
  
  hinge.add(hit);
  car.add(hinge);
  return { group: hinge, panel, hit };
}
// Seat the player in a parked car, door closed, ready to step out.
// car is the parked car group (already placed in its lot). getOutPos is
// { x, z, yaw } where he ends up standing. onGetOut runs once he is out
// (the destination action for an arrival beat, null for a mission).
// opts.quiet seats him without the Get out button and the parked toast:
// the departure beat, where he is about to drive away from the lot.
function seatPlayerInParkedCar(car, getOutPos, onGetOut, opts) {
  if (!car || !getOutPos) return false;
  // A door left swinging from an earlier get-out on this same car must
  // be shut before he sits down again: snap it closed, so no old door
  // is left hanging open beside the new closed one. A swing on another
  // car is left alone; it finishes closing on its own.
  closeCarDoors(car);
  const door = buildCarDoor(car);
  const driver = getAvatar();
  try { if (driver.parent) driver.parent.remove(driver); } catch (e) { /* ignore */ }
  setAvatarPose('sit');
  driver.visible = true;
  // Driver's seat, left side, sitting in the cabin at the same 0.62
  // scale as the drive. The seat base is y 0.35, not 0.02: at 0.02 the
  // rigged driver's head sat at 0.66 m, buried below the cabin floor
  // (0.83) inside the solid lower body, invisible from outside, and
  // his feet dangled at y 0.04, below the body bottom (0.30), poking
  // out from under the car. The 0.44 seat was measured on the old
  // Quaternius rig (head 1.08 m); on the Ara rig it left the head at
  // 1.38 m with the crown at 1.48 m, through the sedan roof at 1.39 m.
  // At 0.35, with the forward-lean sit pose, his head is at 1.22 m
  // and the crown at 1.32 m, under the roof, seen only through the
  // glass, and his feet sit at 0.59/0.88 m, inside the body.
  driver.position.set(-0.38, 0.35, 0.35);
  driver.rotation.set(0, 0, 0);
  driver.scale.set(0.62, 0.62, 0.62);
  car.add(driver);
  parkedSeat = { car, door: door.group, doorHit: door.hit, getOutPos, onGetOut: onGetOut || null, doorOpen: false };
  parkedSeatActive = true;
  // A key held through the drive end (W is the natural one: he holds
  // it to drive) must not step him straight back out on its next
  // repeat: snapshot and clear held keys, so only a fresh press acts.
  suppressHeldKeys();
  // The seated camera orbits with drags (see updateParkedSeatView):
  // start every seat at the default framing, facing the building.
  state.yaw = 0; state.pitch = 0;
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  if (!(opts && opts.quiet)) {
    showGetOutButton();
    toast('You are parked. Click the car door, or Get out, to step outside.');
  }
  return true;
}
// Open the driver's door and step outside. The door swings open and
// then shuts by itself; the player ends up standing beside the car, at
// full size, in third person. Always works while he is seated: the Get
// out button is always visible, and clicking the door does the same thing.
function getOutOfParkedCar() {
  if (!parkedSeatActive || !parkedSeat) return;
  const seat = parkedSeat;
  parkedSeat = null;
  parkedSeatActive = false;
  hideGetOutButton();
  // The key that stepped him out (or one still held from the drive)
  // must not walk him on from the door before he has seen where he
  // is: he stands beside the car until he presses a key afresh, so
  // the briefing finds him at the car, not halfway to the guards.
  suppressHeldKeys();
  // Swing the door open (animated in the animate loop), wait a beat,
  // then swing it shut by itself, so it never stays hanging open.
  doorSwing = { group: seat.door, t: 0, phase: 'open' };
  // Stepping out at the arrival lot: the lot bounds must already be
  // in force, or the per-frame camera clamp shoves the camera to the
  // stale mission bounds (the station view, z 294-314) and he lands
  // in a blue void instead of beside the car. Mission lots keep the
  // bounds they already have. In real Astoria the car stands on a
  // real street, not in the shared lot: the Astoria bounds already
  // cover it, so the lot bounds must not overwrite them (they would
  // clamp him to the lot corner, far from the car).
  if (seat.car === arrivalCar && !astoriaActive) camBounds = ARRIVAL_LOT_BOUNDS;
  // Step out: out of the car, on his feet, at full size, standing at
  // the get-out spot beside the driver's door, facing the building.
  try {
    const driver = getAvatar();
    if (driver.parent === seat.car) { try { seat.car.remove(driver); } catch (e) { /* ignore */ } }
    setAvatarPose('stand');
    driver.scale.set(1, 1, 1);
    driver.rotation.set(0, 0, 0);
    driver.visible = true;
    detachAvatar();
  } catch (e) { /* ignore */ }
  // Place him on foot at the get-out spot and sync the player presence
  // (this also resets the stored ground position, so the next frame does
  // not snap the camera back to where he was before the drive).
  try {
    camera.position.set(seat.getOutPos.x, 1.7, seat.getOutPos.z);
    state.yaw = seat.getOutPos.yaw || 0; state.pitch = 0;
    applyPlayerPresence({ scene, camera, x: seat.getOutPos.x, z: seat.getOutPos.z, yaw: state.yaw, pitch: state.pitch, moving: false, moveDx: 0, moveDz: 0, dt: 0.016, t: Date.now() / 1000, eyeY: 1.7 });
  } catch (e) { /* presence is best effort */ }
  const cb = seat.onGetOut;
  if (cb) {
    // The destination action (briefing, store, interior) waits a beat
    // after the step-out, so the player sees the door swing open and
    // himself standing beside the car in the yard before any modal
    // covers the screen. It used to run in the same frame as the
    // step-out, so the modal opened instantly and the player never saw
    // himself get out: it read as the Get out button doing nothing but
    // opening a popup, and he looked stuck in the car. If a dialogue
    // opens in the meantime (he walked straight to a guard), the
    // briefing waits for it to close; after a few tries it is dropped
    // rather than stacking a modal over a dialogue.
    if (getOutCbTimer) { clearTimeout(getOutCbTimer); getOutCbTimer = null; }
    let tries = 0;
    const runCb = () => {
      getOutCbTimer = null;
      if (!actActive) return;
      if (!document.getElementById('dialogue').classList.contains('hidden')) {
        if (tries < 5) { tries++; getOutCbTimer = setTimeout(runCb, 1000); }
        return;
      }
      try { cb(); } catch (e) { /* destination action is best effort */ }
    };
    getOutCbTimer = setTimeout(runCb, 1400);
  }
}
// Chase camera while the player is seated in a parked car: behind and
// to the driver's side, looking PAST the car toward the building it
// faces, so the destination (the substation yard, the hospital, the
// hall) fills the frame instead of the car's roof with the bright
// street beyond it. Dragging orbits the view around the car (state.yaw
// is the orbit offset, state.pitch the height; both reset on seating
// and again on get-out, so the on-foot facing is never affected).
function updateParkedSeatView() {
  if (!parkedSeat || !parkedSeat.car) return;
  // C cycles the shared first, second and third views. Second and
  // third are orbit views behind the driver's side (close and wide);
  // first is the seated eye point. Dragging orbits in second/third.
  positionDriveCamera(camera, parkedSeat.car, getDriveCameraView(), state.yaw, state.pitch);
}
// Swing the car door after a get-out: it opens to about 66 degrees
// over half a second, holds open for a beat so he sees it, then swings
// shut by itself over about 0.7 s and ends up fully closed (rotation
// exactly 0), never left ajar. It runs on foot as well as seated, so
// the door finishes closing even if he walks away from the car.
function updateDoorSwing(dt) {
  if (!doorSwing || !doorSwing.group) { doorSwing = null; return; }
  const s = doorSwing;
  if (s.phase === 'hold') {
    s.t += dt;
    if (s.t >= 0.8) { s.phase = 'close'; s.t = 0; }
    return;
  }
  if (s.phase === 'close') {
    s.t = Math.min(1, s.t + dt / 0.7);
    const e = 1 - (1 - s.t) * (1 - s.t);
    try { s.group.rotation.y = 1.15 * (1 - e); } catch (err) { /* ignore */ }
    if (s.t >= 1) {
      try { s.group.rotation.y = 0; } catch (err) { /* ignore */ }
      doorSwing = null;
    }
    return;
  }
  s.t = Math.min(1, s.t + dt / 0.6);
  const e = 1 - (1 - s.t) * (1 - s.t);
  try { s.group.rotation.y = 1.15 * e; } catch (err) { /* ignore */ }
  if (s.t >= 1) { s.phase = 'hold'; s.t = 0; }
}
// Station door handle turn, then swing. Touching a handle (click, or
// walking up to the door) turns the lever down over 0.4 s, then the
// door swings open on its hinge over 0.6 s, and only then does the
// player enter or leave. The gates are the same as before: the door
// stays shut before the mission starts and locked without the station
// key. A door that is already open skips the swing and just turns the
// lever before the player passes through.
function tryStationDoor(side) {
  if (stationDoorAnim) return false;
  if (side === 'outside') {
    if (!mission1Started) { toast('Take the rental car to the water facility first - it costs 0.05 ZAMA and is waiting by the platform.'); return false; }
    if (!hasKey('station')) { toast('Locked - needs the station key. It is on the hook beside the door.'); sfxThud(); return false; }
    // He has to be AT the door (1.8 m, the walk-up radius). The gate
    // lives here, not only in the click handler, so every path that
    // can start the door - click, walk-up, anything added later -
    // is refused from across the room. Exit stays key-free; it is
    // not distance-free.
    if (playerDist2D(0, -0.68) > 1.8) { toast('The station door is just ahead - walk to it and use the key.'); return false; }
    stationDoorAnim = { side, phase: 'lever', t: 0, onDone: enterValveRoom };
  } else {
    if (!inValveRoom) return false;
    if (playerDist2D(0, -0.68) > 1.8) { toast('Too far - walk to the door.'); sfxThud(); return false; }
    stationDoorAnim = { side, phase: 'lever', t: 0, onDone: exitValveRoom };
  }
  return true;
}
function updateStationDoorAnim(dt) {
  if (!stationDoorAnim) return;
  const a = stationDoorAnim;
  // One door, one hinge: the station door slab serves both sides, with
  // a brass lever on each face. From outside it swings in (into the
  // room); from inside it swings the other way, out toward the yard.
  const hinge = stationDoorHinge;
  const pivots = stationLeverPivots;
  const alreadyOpen = stationDoorOpen;
  a.t += dt;
  if (a.phase === 'lever') {
    const e = Math.min(1, a.t / 0.4);
    const ang = (Math.PI / 2) * (1 - (1 - e) * (1 - e));
    for (const p of pivots) { if (p) p.rotation.z = ang; }
    if (e >= 1) {
      if (alreadyOpen) {
        // Door is already open: the lever turn is the only feedback,
        // then the player passes through. The camera moves on entry,
        // so the lever returning is not seen.
        const done = a.onDone; stationDoorAnim = null;
        for (const p of pivots) { if (p) p.rotation.z = 0; }
        try { done(); } catch (err) { /* ignore */ }
      } else { a.phase = 'swing'; a.t = 0; }
    }
    return;
  }
  // Swing: the levers spring back up while the door swings open.
  const e = Math.min(1, a.t / 0.6);
  const sw = 1 - (1 - e) * (1 - e);
  const dir = a.side === 'outside' ? 1 : -1;
  if (hinge) hinge.rotation.y = dir * 1.75 * sw;
  for (const p of pivots) { if (p) p.rotation.z = (Math.PI / 2) * (1 - sw); }
  if (e >= 1) {
    stationDoorOpen = true;
    const done = a.onDone; stationDoorAnim = null;
    try { done(); } catch (err) { /* ignore */ }
  }
}
// On a drive arrival, seat the player in the mission's parked car
// instead of standing him beside it. Returns true when he was seated
// (the mission start should not also move him to the drive spawn).
// On any other entry the car is just parked and he spawns normally.
// The flag is only consumed when seating succeeds, so the caller can
// fall back to applyDriveSpawn when the car is missing.
function seatIfDrove(mission, onGetOut) {
  if (!arrivedByDrive) return false;
  const p = PARKING[mission];
  const car = parkedCars[mission];
  if (!p || !p.driveSpawn || !car) return false;
  arrivedByDrive = false;
  return seatPlayerInParkedCar(car, p.driveSpawn, onGetOut || null);
}
// ---------- Parking at every destination: the arrival lot ----------
// The three missions have their own lots. For every other destination
// (a store, a home or visit, a landmark) the drive used to open the
// store UI or the interior at once, and the car vanished. Now a drive
// arrival first shows a small exterior beat: the car parked in a marked
// bay in front of the destination building, with a P sign and the
// building's name over the door. The player starts seated in the car,
// opens the door and steps out, and only then does the store open or the
// interior load. A Skip (no drive) goes straight to the destination, as
// before, and missions keep their own lots.
// Camera bounds while the player is on foot in the shared arrival
// lot: the lot ground is 30 x 30 with the building face at z -7, so
// the box keeps him on the lot in front of the facade. The lot never
// set camBounds, so the stale station view (z 294-314) clamped the
// camera hundreds of metres away the moment he stepped out of the
// car, into empty sky beyond the far plane - the blue void at the
// Hotels and the Symposium Hall. Mission lots keep their own bounds.
const ARRIVAL_LOT_BOUNDS = { x: [-14, 14], z: [-6, 14] };
let arrivalGroup = null;
let arrivalCar = null;
let arrivalSavedMissionVis = null;
let arrivalPendingAction = null;
let arrivalFacadeGroup = null; // the destination building, rebuilt per place
// One shared exterior for every non-mission drive arrival: a ground
// plane, the destination building at the north (its own distinct build
// per place, see buildArrivalFacade) with the destination name over
// the entrance, a marked two-bay lot (reusing buildParkingLot) with the
// car in the west bay facing the building, a street lamp and a tree.
function buildArrivalLot() {
  arrivalGroup = new THREE.Group();
  arrivalGroup.name = 'arrivalLot';
  arrivalGroup.visible = false;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), stdMat({ color: 0x3a3d40, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
  arrivalGroup.add(ground);
  // The destination building lives in its own group, rebuilt for each
  // place so every arrival reads as its own building.
  arrivalFacadeGroup = new THREE.Group();
  arrivalFacadeGroup.name = 'arrivalFacade';
  arrivalGroup.add(arrivalFacadeGroup);
  // The marked lot: the car parks in the west bay, facing the building.
  buildParkingLot(arrivalGroup, 0, 2, -1.4);
  // A street lamp over the lot and a tree beside it, for life.
  try { const lamp = makeStreetLight(0, 0); lamp.position.set(4.5, 0, 0.5); arrivalGroup.add(lamp); } catch (e) { /* lamp is decoration */ }
  try { const tree = makeStreetTree(); tree.position.set(-4.5, 0, 0.5); arrivalGroup.add(tree); } catch (e) { /* tree is decoration */ }
  scene.add(arrivalGroup);
}
// Build the destination building for the arrival lot: each place gets
// its own distinct exterior (the symposium a skyscraper, the wind
// tunnel an industrial lab block, and so on - varied height, facade
// material and roofline). Every variant keeps the same contract with
// the verified arrival beat: the front face sits at z -7 and the
// entrance door at (0, 1.3, -6.95), so the destination sign at
// (0, 5.0, -6.0) stays whole and clear of the facade edge, and the
// car parks in the same marked lot in front of it.
function buildArrivalFacade(key) {
  if (!arrivalFacadeGroup) return;
  const g = arrivalFacadeGroup;
  // Clear the previous place's building.
  for (let i = g.children.length - 1; i >= 0; i--) {
    const c = g.children[i];
    g.remove(c);
    try {
      c.traverse(m => {
        try { if (m.geometry) m.geometry.dispose(); } catch (e) { /* ignore */ }
        try {
          const mats = Array.isArray(m.material) ? m.material : (m.material ? [m.material] : []);
          for (const mm of mats) { try { if (mm.map) mm.map.dispose(); mm.dispose(); } catch (e) { /* ignore */ } }
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }
  const box = (w, h, d, color, x, y, z, opts) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), (opts && opts.mat) || stdMat({ color, roughness: (opts && opts.roughness) || 0.9 }));
    m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
  };
  const texMat = (base, cols, rows, lit) => {
    const tex = skyscraperFacadeTexture(base, cols, rows, lit);
    return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.85 });
  };
  const door = (w, h, color) => box(w || 1.6, h || 2.6, 0.12, color || 0x2a3a4a, 0, (h || 2.6) / 2, -6.95, { roughness: 0.6 });
  const winMat = new THREE.MeshStandardMaterial({ color: 0xffd88a, emissive: 0xffc860, emissiveIntensity: 0.5, roughness: 0.4 });
  const wins = (list) => { for (const [wx, wy] of list) { const w = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.4), winMat); w.position.set(wx, wy, -6.95); g.add(w); } };
  if (key === 'symposium') {
    // A tall skyscraper tower in blue glass.
    box(8, 22, 6, 0, 0, 11, -10, { mat: texMat('#2e4a66', 6, 20, 0.35) });
    box(3, 0.3, 1.2, 0x2a3a4a, 0, 3.2, -6.6, { roughness: 0.6 }); // entrance canopy
    door();
  } else if (key === 'windtunnel') {
    // A wide industrial lab block: shed roof, roof vents, big doors.
    box(20, 5, 6, 0x8a8a82, 0, 2.5, -10);
    const roof = box(20, 0.3, 6.5, 0x6a6a62, 0, 5.2, -10); roof.rotation.x = 0.12;
    for (const vx of [-6, 0, 6]) {
      const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 1.2, 10), stdMat({ color: 0x9aa2a8, roughness: 0.5 }));
      vent.position.set(vx, 5.8, -10); vent.castShadow = true; g.add(vent);
    }
    box(2.2, 3, 0.12, 0x4a5a6a, -3.5, 1.5, -6.95, { roughness: 0.6 });
    box(2.2, 3, 0.12, 0x4a5a6a, 3.5, 1.5, -6.95, { roughness: 0.6 });
    door();
  } else if (key === 'hospital') {
    // A multi-storey white block with a red cross over the entrance.
    box(12, 12, 6, 0, 0, 6, -10, { mat: texMat('#e8ecef', 6, 12, 0.3) });
    box(0.5, 1.6, 0.1, 0xc0392b, 0, 9.5, -6.9, { roughness: 0.6 });
    box(1.6, 0.5, 0.1, 0xc0392b, 0, 9.5, -6.9, { roughness: 0.6 });
    door();
  } else if (key === 'fillingstation') {
    // A forecourt: canopy on posts over two pumps, kiosk behind.
    box(8, 3.5, 4, 0xd8b078, 0, 1.75, -9);
    box(12, 0.3, 6, 0x2e6fb0, 0, 4.2, -4.5, { roughness: 0.7 });
    for (const [px, pz] of [[-5, -6.5], [5, -6.5], [-5, -2.5], [5, -2.5]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 4.2, 10), stdMat({ color: 0x8a949a, roughness: 0.4 }));
      post.position.set(px, 2.1, pz); post.castShadow = true; g.add(post);
    }
    for (const px of [-2, 2]) box(0.7, 1.5, 0.5, 0xc0392b, px, 0.75, -4, { roughness: 0.6 });
    door();
  } else if (key === 'hotels') {
    // A taller limestone slab with many windows.
    box(10, 14, 6, 0, 0, 7, -10, { mat: texMat('#b8a888', 5, 14, 0.35) });
    box(3, 0.3, 1.2, 0x4a3220, 0, 3.2, -6.6, { roughness: 0.6 });
    door();
  } else if (key === 'airport') {
    // A wide low terminal with a control tower beside it.
    box(22, 5, 6, 0, 0, 2.5, -10, { mat: texMat('#e8ecef', 12, 4, 0.3) });
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 14, 12), stdMat({ color: 0xf4f6f8, roughness: 0.7 }));
    tower.position.set(8, 7, -10); tower.castShadow = true; g.add(tower);
    const cab = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 2, 12), stdMat({ color: 0x2a3a4a, roughness: 0.4 }));
    cab.position.set(8, 15, -10); cab.castShadow = true; g.add(cab);
    door();
  } else if (key === 'carpark') {
    // An open-deck parking structure: stacked slabs on columns.
    for (const sy of [0.2, 3.2, 6.2]) box(16, 0.4, 7, 0x9a9a94, 0, sy, -10.5, { roughness: 0.95 });
    for (const cx of [-7.5, -2.5, 2.5, 7.5]) for (const cz of [-7.5, -13.5]) box(0.4, 6.4, 0.4, 0x8a8a84, cx, 3.2, cz, { roughness: 0.95 });
    for (const py of [3.6, 6.6]) box(16, 0.8, 0.2, 0x8a8a84, 0, py, -7.1, { roughness: 0.95 });
    box(3, 3, 2, 0xd8b078, 0, 1.5, -8, { roughness: 0.9 }); // office at the entrance
    door();
  } else if (key === 'industry') {
    // A brick factory block with two chimneys.
    box(14, 7, 6, 0, 0, 3.5, -10, { mat: texMat('#7a4636', 6, 6, 0.25) });
    for (const cx of [-4.5, 4.5]) {
      const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.9, 11, 12), stdMat({ color: 0xf4f6f8, roughness: 0.7 }));
      ch.position.set(cx, 5.5, -11); ch.castShadow = true; g.add(ch);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 0.82, 1.2, 12), stdMat({ color: 0xc0392b, roughness: 0.7 }));
      band.position.set(cx, 10.2, -11); g.add(band);
    }
    door();
  } else if (key === 'policestation') {
    // A civic stone block with a columned portico.
    box(12, 8, 6, 0, 0, 4, -10, { mat: texMat('#cfc4ae', 6, 8, 0.3) });
    for (const cx of [-1.6, 1.6]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 3.2, 10), stdMat({ color: 0xe8e2d4, roughness: 0.8 }));
      col.position.set(cx, 1.6, -6.5); col.castShadow = true; g.add(col);
    }
    box(4.2, 0.4, 1.0, 0xe8e2d4, 0, 3.4, -6.5, { roughness: 0.8 });
    door();
  } else if (key === 'navybarracks') {
    // A long low barracks block under a flat roof.
    box(20, 4, 6, 0x6a6a5a, 0, 2, -10);
    box(20.5, 0.3, 6.5, 0x4a4a48, 0, 4.15, -10, { roughness: 0.95 });
    wins([[-7, 2.2], [-4, 2.2], [4, 2.2], [7, 2.2]]);
    door();
  } else if (key === 'sensorvault') {
    // A squat dark secure block with a heavy door.
    box(10, 4, 6, 0x3a3a38, 0, 2, -10, { roughness: 0.95 });
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 10), stdMat({ color: 0x6a6a66, roughness: 0.6 }));
    vent.position.set(3, 4.4, -10); g.add(vent);
    door(2.2, 2.8, 0x2a2e33);
  } else if (key === 'clothing' || key === 'dealership') {
    // A shopfront with an awning and big glass windows.
    box(12, 5, 5, 0x8a7a68, 0, 2.5, -9.5);
    const awn = box(8, 0.15, 1.6, key === 'clothing' ? 0xc0392b : 0x2e6fb0, 0, 3.0, -6.6, { roughness: 0.8 });
    awn.rotation.x = -0.3;
    wins([[-3, 1.8], [3, 1.8]]);
    door();
  } else if (key === 'zama' || key === 'court') {
    // A dark glass office tower (the landmarks).
    box(9, 16, 6, 0, 0, 8, -10, { mat: texMat('#232c33', 8, 16, 0.4) });
    door();
  } else if (key === 'mansion' || key === 'safehouse') {
    // A house: cream walls under a pitched roof.
    box(10, 5, 5, 0xd8cfc0, 0, 2.5, -9.5);
    const r1 = box(10.6, 0.25, 3.4, 0x6a4a30, 0, 5.6, -8.6, { roughness: 0.9 }); r1.rotation.x = 0.5;
    const r2 = box(10.6, 0.25, 3.4, 0x6a4a30, 0, 5.6, -10.4, { roughness: 0.9 }); r2.rotation.x = -0.5;
    wins([[-3.5, 2.4], [3.5, 2.4]]);
    door();
  } else {
    // The original shared facade (terminal, Market Street, anything else).
    box(16, 6, 2, 0x8a7a68, 0, 3, -8);
    wins([[-5.5, 3.6], [-3.5, 3.6], [3.5, 3.6], [5.5, 3.6]]);
    door();
  }
  // The building name as a real advertising board mounted on the wall
  // face (front face z -7), not floating text: a dark board with a gold
  // frame, the name on top and the area below, sized to the facade so
  // it sits clear of the door and under the roofline. The board is
  // rebuilt with the facade, so every arrival reads as its own
  // neighbourhood, not the same street.
  const bp = ARRIVAL_BOARD[key] || ARRIVAL_BOARD.default;
  const bname = ((TRAVEL_PLACES[key] && TRAVEL_PLACES[key].name) || 'DESTINATION').toUpperCase();
  const board = makeWallBoard(bname, areaNameFor(key), bp.w, bp.h);
  board.name = 'areaSign'; board.userData.areaName = areaNameFor(key);
  board.position.set(0, bp.y, -6.92);
  g.add(board);
}
// Show the arrival beat for a destination just driven to. The mission
// scene hides while the beat runs; the car parks in the lot; the player
// starts seated in it. On get-out the lot hides, the mission scene
// comes back, the view resets, and the destination action runs (the
// store opens, the interior loads, or the landmark card shows).
function showArrivalBeat(name, onGetOut, key) {
  if (!arrivalGroup) buildArrivalLot();
  arrivalSavedMissionVis = [mission1.visible, mission2.visible, mission3.visible];
  mission1.visible = false; mission2.visible = false; mission3.visible = false;
  if (travelGroup) travelGroup.visible = false;
  if (trekGroup) trekGroup.visible = false;
  // The car now waits in this lot at this place: coming back out of
  // the interior returns him here, beside it (see returnToParkedCar).
  if (key) { lotCarPlaceKey = key; parkedPlaceKey = key; }
  buildArrivalFacade(key);
  let car;
  if (lotEntryParkedCar && lotEntryParkedCar.car && !lotEntryParkedCar.mission) {
    // He drove in and parked it himself: adopt his car, already in
    // the lot in the marked bay, instead of placing a fresh one there.
    // The car stays exactly where he parked it, facing as he left it.
    car = lotEntryParkedCar.car;
    lotEntryParkedCar = null;
  } else {
    try { disposeCarGroup(arrivalCar); } catch (e) { /* ignore */ }
    arrivalCar = null;
    car = buildPlayerCar();
    car.position.set(-1.4, 0, 2);
    car.rotation.y = Math.PI; // facing north, toward the building
    arrivalGroup.add(car);
  }
  arrivalCar = car;
  arrivalGroup.visible = true;
  // The lot is the scene now: the walk bounds must cover it, or the
  // per-frame camera clamp shoves the camera to the stale mission
  // bounds the moment he steps out of the car.
  camBounds = ARRIVAL_LOT_BOUNDS;
  arrivalPendingAction = onGetOut || null;
  // Seating must never throw past this point: a failure here used to
  // propagate into the drive completion and could leave the player
  // on foot with no arrival beat (the hospital arrival spawned him
  // on foot once on the live check). Fall back to stepping straight
  // into the destination instead.
  // The step-out spot sits beside the car, clear of its box: a car he
  // parked himself can sit up to 0.8 m off the bay centre, so the old
  // fixed spot (0.1, 2) could land inside the car's own box.
  const carBox = carBoxAt(car.position.x, car.position.z, car.rotation.y);
  const outSpot = { x: carBox.x1 + 0.6, z: car.position.z, yaw: 0 };
  let seated = false;
  try {
    seated = seatPlayerInParkedCar(car, outSpot, () => {
      hideArrivalBeat();
      try { resetView(); } catch (e) { /* view is best effort */ }
      if (arrivalPendingAction) { const cb = arrivalPendingAction; arrivalPendingAction = null; try { cb(); } catch (err) { /* destination action is best effort */ } }
    });
  } catch (e) { seated = false; }
  if (!seated) {
    hideArrivalBeat();
    if (onGetOut) { try { onGetOut(); } catch (e) { /* ignore */ } }
  }
}
function hideArrivalBeat() {
  if (arrivalGroup) arrivalGroup.visible = false;
  if (arrivalSavedMissionVis) {
    mission1.visible = arrivalSavedMissionVis[0];
    mission2.visible = arrivalSavedMissionVis[1];
    mission3.visible = arrivalSavedMissionVis[2];
    arrivalSavedMissionVis = null;
  }
}
// ---------- Back to the parked car ----------
// Coming out of an interior (or closing the store or a landmark card)
// puts him back in the arrival lot BESIDE his parked car, with a gold
// Get in the car button: the journey continues from where the car is
// parked, never from a reset spawn. Getting in only seats him in the
// car, so he can drive out of the lot himself; the map never pops up
// on its own, it opens only from the Map button by the mission board
// (or the M key). Closing the map while seated steps him back out
// beside the car; closing it while standing puts the mission scene
// back, as before. When there is no lot car (a Skip arrival), the
// map opens directly, exactly as it used to.
let getInBtnEl = null;
function showGetInButton() {
  if (!getInBtnEl) {
    getInBtnEl = document.createElement('div');
    getInBtnEl.id = 'getInBtn';
    getInBtnEl.innerHTML = '<button type="button" id="getInBtnInner" style="padding:14px 26px;font-size:17px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:10px;cursor:pointer;box-shadow:0 2px 12px rgba(0,0,0,0.5);">Get in the car</button>';
    getInBtnEl.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:56;text-align:center;pointer-events:auto;';
    document.body.appendChild(getInBtnEl);
    const inner = document.getElementById('getInBtnInner');
    inner.onclick = () => { getInParkedCar(); };
    inner.addEventListener('pointerup', () => { getInParkedCar(); });
  }
  getInBtnEl.style.display = 'block';
}
function hideGetInButton() { if (getInBtnEl) getInBtnEl.style.display = 'none'; }
// The Map button by the mission board: a gold button under the
// Objectives panel at the left edge of the screen, the way the city
// map opens on demand (the M key does the same). Getting in the car
// never opens the map by itself, so the button has to be easy to
// find: it sits right under the mission list, visible on foot and
// while driving, in Act II only.
let mapButtonEl = null;
function showMapButton() {
  if (!mapButtonEl) {
    mapButtonEl = document.createElement('button');
    mapButtonEl.id = 'act2MapBtn';
    mapButtonEl.type = 'button';
    mapButtonEl.textContent = 'MAP - New York (M)';
    mapButtonEl.title = 'Open the city map - pick where to drive (or press M)';
    mapButtonEl.style.cssText = 'display:block;width:100%;margin:8px 0 0;padding:10px;font-size:15px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:8px;cursor:pointer;';
    mapButtonEl.onclick = () => { openCityMap(); };
    // Right under the mission board (the Objectives panel in the HUD).
    // In the live page the panel exists; in a bare DOM it does not,
    // so the button falls back to a fixed button at the left edge.
    const obj = document.getElementById('objectives');
    if (obj && obj.parentNode && typeof obj.parentNode.insertBefore === 'function') {
      try { obj.parentNode.insertBefore(mapButtonEl, obj.nextSibling); } catch (e) { document.body.appendChild(mapButtonEl); }
    } else {
      mapButtonEl.style.cssText += 'position:fixed;left:12px;top:340px;width:200px;z-index:6;';
      document.body.appendChild(mapButtonEl);
    }
  }
  mapButtonEl.style.display = '';
}
function hideMapButton() { if (mapButtonEl) mapButtonEl.style.display = 'none'; }
// The Get in car button: after getting out, the way back in must be
// offered whenever he is on foot near his car, and hidden when he
// walks away. The old code only showed it on the return-from-interior
// beat and on the map-close step-out, so after a briefing or a mission
// arrival he stood beside the car with no way back in. The button is
// a proximity offer (3 m from the car centre), not a scene flag.
const GET_IN_DIST = 3;
let nearCarForGetIn = null; // the car the button would seat him in
function carForGetIn() {
  if (parkedSeatActive || travelActive || lotExitActive || lotEntryActive) return null;
  if (astoriaActive) return arrivalCar;
  if (arrivalGroup && arrivalGroup.visible && arrivalCar) return arrivalCar;
  const m = mission1.visible ? 1 : mission2.visible ? 2 : mission3.visible ? 3 : 0;
  if (m && parkedCars[m]) return parkedCars[m];
  return null;
}
function updateGetInButton() {
  const car = carForGetIn();
  if (!car) { nearCarForGetIn = null; hideGetInButton(); return; }
  // The camera is the player's live position in the on-foot frame
  // (playerPos is only synced at the end of the frame).
  const d = Math.hypot(camera.position.x - car.position.x, camera.position.z - car.position.z);
  if (d <= GET_IN_DIST) { nearCarForGetIn = car; showGetInButton(); }
  else { nearCarForGetIn = null; hideGetInButton(); }
}
function getInParkedCar() {
  const car = nearCarForGetIn || carForGetIn();
  if (!car || parkedSeatActive) return;
  hideGetInButton();
  // Step-out spot beside the car, clear of its box: the old fixed
  // spot (0.1, 2) only fits the arrival lot's bay.
  const ab = carBoxAt(car.position.x, car.position.z, car.rotation.y);
  const out = { x: ab.x1 + 0.6, z: car.position.z, yaw: 0 };
  const seated = seatPlayerInParkedCar(car, out, () => {
    // Stepped back out (the map was closed while seated): he is
    // beside the car again, so the way back in is offered again.
    if (atParkedLot) showGetInButton();
    else if (astoriaActive) showGetInButton();
  });
  // Getting in only seats him in the car: the map never pops up on
  // its own. He drives out of the lot himself, and opens the map from
  // the Map button by the mission board whenever he wants to pick a
  // destination.
  if (seated) toast('You are in the car. Open the Map by the mission board to pick a destination, or drive out of the lot yourself.');
  else showGetInButton();
}
export function returnToParkedCar() {
  if (lotCarPlaceKey && arrivalCar && arrivalGroup && !travelActive) {
    clearStaleOnFootBlockers();
    atParkedLot = true;
    arrivalSavedMissionVis = [mission1.visible, mission2.visible, mission3.visible];
    mission1.visible = false; mission2.visible = false; mission3.visible = false;
    if (travelGroup) travelGroup.visible = false;
    if (trekGroup) trekGroup.visible = false;
    arrivalGroup.visible = true;
    // Back in the lot: the walk bounds must cover it, or the
    // per-frame camera clamp shoves the camera to the stale mission
    // bounds and he lands in a blue void instead of beside the car.
    camBounds = ARRIVAL_LOT_BOUNDS;
    try {
      camera.position.set(0.1, 1.7, 2);
      state.yaw = 0; state.pitch = 0;
      setPlayerPos(0.1, 2);
    } catch (e) { /* ignore */ }
    showGetInButton();
    toast('Your car is parked here. Get in to drive on.');
    return;
  }
  openCityMap(parkedPlaceKey || undefined);
}
// The valve room inside the control station: the player enters through
// the station door and walks to the valves. A separate bounds box, so
// WASD stays inside the room while he is in there.
const VALVE_ROOM_BOUNDS = { pos: [0, 1.7, -2], yaw: 0, x: [-3.4, 3.4], z: [-5.4, -1.4] };
let inValveRoom = false;
let stationDoorLockedAt = -10; // throttle for the "locked" toast at the door
// Station door handle + swing: the outside door and the inside exit door
// each sit in a hinge group at the door's edge, with lever handles that
// turn before the door swings. The levers rest horizontal (90 degrees
// from straight up) and press down to 180 degrees; the door then swings
// open on its hinge and stays open. stationDoorAnim is the sequence in
// progress ({ side, phase, t, onDone }) or null; the open flags stop the
// swing from replaying when the player comes back through an open door.
let stationDoorHinge = null, stationLeverPivots = [], stationDoorHandleParts = [];
let stationDoorAnim = null, stationDoorOpen = false;
function resetView() {
  if (!actActive) return;
  // Reset view is the recovery button: recover the input too. A
  // keyup lost to a focus change leaves a movement key stuck on
  // (the player walks straight back to the wall after the reset),
  // and a phantom pinch pointer freezes every drag. Clear both.
  for (const k in keys) keys[k] = false;
  dragging = false; dragMoved = 0;
  // Reset during the catwalk climb abandons the climb: dismiss the
  // hold prompt silently (its callback would advance the climb from
  // the reset spot) and put his feet back on the deck.
  try {
    if (catwalkClimb) { dismissQTE(); catwalkClimb = null; climbHolding = false; catwalkGroundY = 0; } catwalkDownHeld = false; try { endClimbCamera(); } catch (e) { /* ignore */ } try { hideCatwalkDownBtn(); } catch (e) { /* ignore */ }
  } catch (e) { /* climb state is declared below; a reset before it exists has nothing to clear */ }
  try { clearPinchPointers(); } catch (e) { /* ignore */ }
  if (inValveRoom) {
    camera.position.set(VALVE_ROOM_BOUNDS.pos[0], VALVE_ROOM_BOUNDS.pos[1], VALVE_ROOM_BOUNDS.pos[2]);
    state.yaw = VALVE_ROOM_BOUNDS.yaw; state.pitch = 0; camBounds = VALVE_ROOM_BOUNDS;
    // Keep the stored player position in step, or the next frame's
    // beginPlayerFrame teleports the camera back to the old spot and
    // undoes the reset.
    try { setPlayerPos(VALVE_ROOM_BOUNDS.pos[0], VALVE_ROOM_BOUNDS.pos[2]); } catch (e) { /* ignore */ }
    return;
  }
  // Before Mission 1 has started, Reset view returns the player to the
  // platform where he stepped off the train, not to the mission spawn.
  if (state.mission === 1 && !mission1Started) {
    camera.position.set(ARRIVAL_VIEW.pos[0], ARRIVAL_VIEW.pos[1], ARRIVAL_VIEW.pos[2]);
    state.yaw = ARRIVAL_VIEW.yaw; state.pitch = 0; camBounds = STATION_VIEW;
    try { setPlayerPos(ARRIVAL_VIEW.pos[0], ARRIVAL_VIEW.pos[2]); } catch (e) { /* ignore */ }
    return;
  }
  const v = VIEWS[state.mission];
  camera.position.set(v.pos[0], v.pos[1], v.pos[2]);
  state.yaw = v.yaw; state.pitch = 0; camBounds = v;
  try { setPlayerPos(v.pos[0], v.pos[2]); } catch (e) { /* ignore */ }
}
document.getElementById('resetViewBtn').onclick = resetView;
canvas.style.touchAction = 'none';
let dragging = false, lx = 0, ly = 0, dragMoved = 0;
canvas.addEventListener('pointerdown', e => {
  if (!actActive) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  dragging = true; dragMoved = 0; lx = e.clientX; ly = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* fallback */ }
});
canvas.addEventListener('pointermove', e => {
  if (!actActive) return;
  if (!dragging) return;
  const dx = e.clientX - lx, dy = e.clientY - ly;
  dragMoved += Math.abs(dx) + Math.abs(dy);
  state.yaw -= dx * 0.0012; state.pitch -= dy * 0.0012;
  // Full 360-degree look: the yaw wraps around instead of stopping at
  // a wall, so the player can turn all the way around and see behind.
  if (state.yaw > Math.PI) state.yaw -= Math.PI * 2;
  if (state.yaw < -Math.PI) state.yaw += Math.PI * 2;
  // Look up and down freely, almost straight up and straight down, so
  // the player can turn his head like a person. Stops just short of
  // straight up/down (1.5 rad = 86 deg) so the view never flips over.
  // A NaN (a bad event coordinate, a synthetic drag) would pass straight
  // through Math.min/Math.max and wedge the pitch forever: every later
  // drag keeps producing NaN and the camera can never be levelled again.
  // Reset a non-finite angle to level before clamping.
  if (!isFinite(state.yaw)) state.yaw = 0;
  if (!isFinite(state.pitch)) state.pitch = 0;
  state.pitch = Math.max(-1.5, Math.min(1.5, state.pitch));
  lx = e.clientX; ly = e.clientY;
});
function endDrag() { dragging = false; }
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
addEventListener('pointerup', endDrag);
addEventListener('blur', endDrag);
const keys = {};
// Held-key suppression: a key already held when the player sits in a
// parked car (or steps out of one) must not act until it is released
// and pressed again. Without this, holding W through the end of a
// drive made the next key-repeat step him out of the car in the same
// frame he sat down: the gold Get out button flashed for one frame,
// the briefing fired while he was already walking, and he walked
// straight into the guard trigger - the arrival read as "no button,
// stuck on a street, dialogue auto-fired at the car".
const suppressedKeys = new Set();
function suppressHeldKeys() {
  for (const k in keys) {
    if (keys[k]) { suppressedKeys.add(k); keys[k] = false; }
  }
}
addEventListener('keydown', e => {
  if (!actActive) return;
  const k = e.key.toLowerCase();
  if (suppressedKeys.has(k)) return;
  // Driving out of the lot owns the keys: the exit phase has its own
  // capture-phase handler, and W while seated would otherwise step
  // him straight back out of the car. Driving in owns them the same way.
  if (lotExitActive || lotEntryActive) return;
  keys[k] = true;
  // Seated in a parked car, the natural "let me move" keys step him
  // out first: without this a missed button click left WASD, drags,
  // Reset and C all dead in the seated branch and the arrival read
  // as frozen. The key is then suppressed (see getOutOfParkedCar),
  // so he stands beside the car until he presses it afresh.
  if (parkedSeatActive && (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright' || k === 'e')) getOutOfParkedCar();
  if (k === 'r') resetView();
});
addEventListener('keyup', e => { if (!actActive) return; const k = e.key.toLowerCase(); keys[k] = false; suppressedKeys.delete(k); });
// A keyup lost to a focus change would leave a movement key stuck on
// forever (W cancelled by a phantom S reads as "cannot move, reload
// required"): drop every held key when the window loses focus.
addEventListener('blur', () => { for (const k in keys) keys[k] = false; suppressedKeys.clear(); });
addEventListener('resize', () => { if (!actActive) return; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

// ---------- Characters (shared across missions) ----------
const humans = []; // {group, name, baseScale, phase}
const humanGroups = [];
const modelGroups = {};
// Guard patrol: the two substation guards walk the gate line (see
// loadHumans). Each entry: {group, baseX, baseZ, phase}.
const guardPatrol = [];
const guardMarkers = [];
// Gold "!" marker texture, drawn once and shared by both guard markers.
const guardMarkerTex = (() => {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffd166'; ctx.beginPath(); ctx.arc(64, 64, 56, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#111111'; ctx.font = 'bold 84px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('!', 64, 68);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
})();
function placeHuman(group, name, x, z, faceYaw, baseScale) {
  group.position.set(x, 0, z);
  // Set the FULL rotation, never just .y: a cloned group (the guard
  // clones, Derrick) carries its source's quaternion, and THREE
  // re-derives the Euler from it in the gimbal-flipped form
  // (-PI, 0, -PI) for a PI yaw. Writing .y on that form produces
  // (-PI, yaw, -PI), whose effective yaw is PI - yaw - the guards
  // faced exactly away from the player after stand-down on the
  // live check while every rotation-based test passed.
  group.rotation.set(0, faceYaw, 0);
  group.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  // Keep the full build scale: rigged people are built wider than
  // tall (body.width on X/Z), and the per-frame breathing loop must
  // preserve that width instead of resetting X/Z to the height
  // scale (which shrank fat builds by a fifth and buried the
  // guards' kit inside their bodies).
  humans.push({ group, name, baseScale, baseScaleX: group.scale.x || baseScale, baseScaleZ: group.scale.z || baseScale, phase: Math.random() * 6 });
  humanGroups.push(group); modelGroups[name] = { group };
  return group;
}
// Caleb's loaded scan, kept at module level so a guard can be built
// from it whenever the yard needs one (see ensureGuards).
let calebBase = null;
// Remove the cap, brim and badge cloned from Caleb. They are removed
// by NAME, not by height: the old height filter (drop every direct
// child above y 1.0) also dropped the model's own head, hair,
// eyebrows, eyelashes and teeth, whose nodes sit at y 1.6-1.7 as
// direct children of the scan - Derrick and both guards rendered
// headless.
function stripCalebKit(grp) {
  for (const c of [...grp.children]) {
    if (c.name === 'calebCap' || c.name === 'calebBrim' || c.name === 'calebBadge') grp.remove(c);
  }
}
// Measure which way a guard figure visually faces in its own space,
// from its face-feature geometry: the scan's named face parts
// (eyebrow, eyelash, teeth) or a rig's face features under the Head
// bone. Returns 0 when the face sits at +Z, PI when it sits at -Z,
// null when no features are found (caller falls back to the table
// value). The facing code then points the VISUAL face at its target
// by construction, whichever model file is actually served - the
// live check found a guard facing exactly away from the player
// while every rotation-based check passed.
function measureGuardFaceYaw(group) {
  try {
    // Zero the rotation with a full set, and restore the saved
    // Euler the same way: a cloned group's Euler can sit in the
    // gimbal-flipped form (-PI, 0, -PI), where setting .y alone
    // does not zero the rotation, and restoring via the quaternion
    // re-derives that flipped form.
    const saved = group.rotation.clone();
    group.rotation.set(0, 0, 0);
    group.updateWorldMatrix(true, true);
    const pts = [];
    const v = new THREE.Vector3();
    group.traverse(o => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const nm = o.name || '';
      if (/eyebrow|eyelash|teeth/i.test(nm)) {
        const b = new THREE.Box3().setFromObject(o); b.getCenter(v); pts.push(v.clone()); return;
      }
      let p = o.parent, underHead = false;
      while (p) { if (p.isBone && /head/i.test(p.name || '')) { underHead = true; break; } p = p.parent; }
      if (underHead) { o.getWorldPosition(v); pts.push(v.clone()); }
    });
    group.rotation.copy(saved);
    if (!pts.length) return null;
    const gp0 = new THREE.Vector3(); group.getWorldPosition(gp0);
    let cz = 0; for (const p of pts) cz += p.z - gp0.z;
    return cz < 0 ? Math.PI : 0;
  } catch (e) { return null; }
}
// The crowd model a rigged person was built from, found by matching
// the Walk clip the person's mixer is playing against the loaded
// models' clip lists (makeRiggedPerson does not hand the model back).
// Used to give guards the matching Idle clip and to keep the guard
// line male (the bluff dialogue addresses them as gentlemen).
function guardModelFor(person) {
  try {
    const models = getCrowdModels() || [];
    if (!person || !person.mixer) return null;
    for (const m of models) {
      const walk = THREE.AnimationClip.findByName(m.animations || [], 'Walk');
      if (walk && person.mixer.existingAction(walk)) return m;
    }
    const acts = person.mixer._actions || [];
    const clip = acts.length ? acts[0].getClip() : null;
    if (clip) return models.find(m => (m.animations || []).indexOf(clip) !== -1) || null;
  } catch (e) { /* best effort */ }
  return null;
}
// The two guards' looks for the static scan fallback: real skin
// tones from the crowd range (deep brown and normal brown, never the
// fairest beige that blows out to white under the yard floodlights),
// dark navy security uniform. The walking guards wear the realistic
// Ara security uniform instead (see buildRiggedGuardEntry).
const GUARD_LOOKS = {
  guard1: { skin: 0x5a3a22, hair: 0x141414, shirt: 0x22345c, pants: 0x161c28 },
  guard2: { skin: 0x8a5a3a, hair: 0x3a2418, shirt: 0x22345c, pants: 0x161c28 }
};
// Dress a guard figure in his security kit: a dark navy cap with a
// brim, a SECURITY patch and a gold badge on the chest, and a belt.
// The kit rides in a counter-scaled child group, so its parts are
// sized in true metres from the figure's own measurements whichever
// model (rigged Atlas or Caleb scan) is under it. frontSign is the
// model's facing in its own space (-1 Atlas rigs, +1 the scan).
//
// The measurements come from the POSED figure (skinned vertices with
// bone transforms applied), not Box3.setFromObject: that reads the
// bind-pose geometry box, which is about 0.25 m shorter than the
// walking figure and misjudges his depth, so the cap landed inside
// his head and the patch and badge inside his chest - the live
// check saw no kit at all. The scan has no skeleton, so its plain
// mesh vertices are the posed figure already.
function dressGuardKit(group, frontSign, person) {
  try {
    const front = frontSign < 0 ? -1 : 1;
    const savedPos = group.position.clone();
    const savedRot = group.rotation.clone();
    group.position.set(0, 0, 0);
    group.rotation.set(0, 0, 0);
    // Pose the rig in its neutral Idle stance for the measurement:
    // the Walk clip's root/hips travel offsets the figure from the
    // group origin by up to a metre at some phases, which put the
    // kit beside the body instead of on it. Idle stands him centred
    // and still, the way the frame loop's root recentre holds him.
    let restoreWalk = null;
    if (person && person.mixer) {
      try {
        const idleClip = person.model ? THREE.AnimationClip.findByName(person.model.animations || [], 'Idle') : null;
        const acts = person.mixer._actions || [];
        const walkAction = acts.length ? acts[0] : null;
        if (idleClip) {
          const idleAction = person.mixer.clipAction(idleClip);
          const savedWeight = walkAction ? walkAction.getEffectiveWeight() : 1;
          idleAction.reset();
          idleAction.setEffectiveWeight(1);
          idleAction.play();
          if (walkAction) walkAction.setEffectiveWeight(0);
          person.mixer.update(0.001);
          restoreWalk = () => {
            try {
              idleAction.stop();
              if (walkAction) walkAction.setEffectiveWeight(savedWeight);
              person.mixer.update(0.001);
            } catch (e) { /* ignore */ }
          };
        } else {
          updateRiggedPerson(person, 0);
        }
        if (person.rootBone && person.rootRest) {
          person.rootBone.position.x = person.rootRest.x;
          person.rootBone.position.z = person.rootRest.z;
        }
      } catch (e) { /* measure whatever pose stands */ }
    }
    group.updateWorldMatrix(true, true);
    // Sample the figure's vertices in measured space (group at the
    // origin, rotation zero, build scale applied). Skinned vertices
    // are transformed by hand (bone world matrix times bone inverse
    // times the bind matrix): applyBoneTransform's result depends
    // on bindMatrixInverse freshness, which put the kit beside the
    // body instead of on it. Plain meshes (the scan) take the mesh
    // matrix instead.
    const pts = [];
    const v = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const bm = new THREE.Matrix4();
    group.traverse(o => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      const pos = o.geometry.attributes.position;
      const step = Math.max(1, Math.floor(pos.count / 1500));
      const si = o.geometry.attributes.skinIndex;
      const sw = o.geometry.attributes.skinWeight;
      if (o.isSkinnedMesh && o.skeleton && si && sw) {
        const bones = o.skeleton.bones;
        const boneInverses = o.skeleton.boneInverses;
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.bindMatrix);
          const acc = new THREE.Vector3();
          const ws = [sw.getX(i), sw.getY(i), sw.getZ(i), sw.getW(i)];
          const is = [si.getX(i), si.getY(i), si.getZ(i), si.getW(i)];
          for (let k = 0; k < 4; k++) {
            if (!ws[k] || !bones[is[k]]) continue;
            bm.multiplyMatrices(bones[is[k]].matrixWorld, boneInverses[is[k]]);
            acc.addScaledVector(tv.copy(v).applyMatrix4(bm), ws[k]);
          }
          pts.push(acc);
        }
      } else {
        for (let i = 0; i < pos.count; i += step) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
          pts.push(v.clone());
        }
      }
    });
    group.position.copy(savedPos);
    group.rotation.copy(savedRot);
    if (restoreWalk) restoreWalk();
    if (pts.length < 20) return;
    const all = new THREE.Box3();
    for (const p of pts) all.expandByPoint(p);
    if (!isFinite(all.min.y) || !isFinite(all.max.y) || all.max.y <= all.min.y) return;
    const height = all.max.y - all.min.y;
    const centreX = (all.min.x + all.max.x) / 2;
    const bandBox = (lo, hi, colHalf) => {
      const b = new THREE.Box3();
      for (const p of pts) {
        if (p.y < all.min.y + height * lo || p.y > all.min.y + height * hi) continue;
        if (colHalf && Math.abs(p.x - centreX) > colHalf) continue;
        b.expandByPoint(p);
      }
      return b;
    };
    const headBand = bandBox(0.84, 1.01, 0.35);
    const chestCol = bandBox(0.60, 0.82, 0.24);
    const hipsCol = bandBox(0.44, 0.58, 0.30);
    // The figure's own centre in measured space (the hips band is
    // the torso core): kit parts sit on him wherever he stands.
    const cx = (hipsCol.min.x + hipsCol.max.x) / 2;
    const cz = (hipsCol.min.z + hipsCol.max.z) / 2;
    const headW = Math.max(0.2, headBand.max.x - headBand.min.x);
    const headD = Math.max(0.2, headBand.max.z - headBand.min.z);
    const headR = Math.max(headW, headD) / 2 + 0.015;
    const chestFront = front > 0 ? chestCol.max.z - cz : cz - chestCol.min.z;
    const chestY = (chestCol.min.y + chestCol.max.y) / 2;
    const hipsW = Math.max(0.3, hipsCol.max.x - hipsCol.min.x);
    const hipsD = Math.max(0.24, hipsCol.max.z - hipsCol.min.z);
    const hipsY = (hipsCol.min.y + hipsCol.max.y) / 2;
    const kit = new THREE.Group();
    kit.name = 'guardKitGroup';
    kit.scale.set(1 / (group.scale.x || 1), 1 / (group.scale.y || 1), 1 / (group.scale.z || 1));
    group.add(kit);
    const navy = new THREE.MeshStandardMaterial({ color: 0x16233c, roughness: 0.85 });
    const add = (mesh, part) => {
      mesh.name = 'guardKit'; mesh.userData.kitPart = part;
      mesh.frustumCulled = false; mesh.castShadow = true;
      kit.add(mesh); return mesh;
    };
    // The realistic Ara security figure already wears his cap, badge
    // and belt, baked into the model; only the SECURITY chest patch
    // is added, because the model carries no lettering. The static
    // scan fallback gets the whole kit as before.
    const bakedUniform = !!(person && person.kind === 'security');
    if (!bakedUniform) {
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(headR * 0.94, headR, 0.14, 14), navy);
      crown.position.set(cx, all.max.y + 0.06, cz); add(crown, 'cap');
      const brim = new THREE.Mesh(new THREE.BoxGeometry(headW * 0.85, 0.02, 0.17), new THREE.MeshStandardMaterial({ color: 0x0d0d0d, roughness: 0.4 }));
      brim.position.set(cx, all.max.y + 0.0, cz + front * (headD / 2 + 0.06)); add(brim, 'cap');
    }
    const patch = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.12), new THREE.MeshBasicMaterial({ map: signTexture('SECURITY', '#16233c', '#ffd166', ''), transparent: false }));
    patch.position.set(cx + 0.03, chestY, cz + front * (chestFront + 0.02));
    if (front < 0) patch.rotation.y = Math.PI;
    add(patch, 'patch');
    if (!bakedUniform) {
      const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.012, 12), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.25 }));
      badge.rotation.x = Math.PI / 2;
      badge.position.set(cx - 0.14, chestY + 0.08, cz + front * (chestFront + 0.025)); add(badge, 'badge');
      const belt = new THREE.Mesh(new THREE.BoxGeometry(hipsW + 0.05, 0.07, hipsD + 0.05), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 }));
      belt.position.set(cx, hipsY, cz); add(belt, 'belt');
    }
  } catch (e) { /* the kit is dressing; never break a guard build */ }
}
// Build one substation guard as a rigged crowd person in a dark navy
// security uniform, Walk clip playing, matching Idle clip ready for
// stand-down. Returns the patrol entry (group already in the yard)
// or null when the crowd models are not loaded yet.
//
// Why rigged, not a Caleb clone: Act II's Caleb (models/caleb.glb)
// is a static scan - eight unskinned meshes, no bones, no clips - so
// a clone can only ever glide when the patrol translates it (the
// live-play report: guards sliding instead of walking back and
// forth). A rigged guard walks the gate line for real. Caleb himself
// and Derrick keep the scan (neither patrols).
function buildRiggedGuardEntry(gname, gx, gz) {
  let person = null, model = null, look = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    look = Object.assign({}, GUARD_LOOKS[gname] || GUARD_LOOKS.guard1);
    // Guards wear the realistic Ara security uniform, generated
    // already in uniform (near-black shirt and trousers, cap, silver
    // badge, earpiece, boots), the same realistic build as the
    // player and the crowd. The look is kept for the static fallback
    // and the heal bookkeeping; the Ara figure is never recoloured.
    const p = makeRiggedPerson({ x: gx, z: gz, heading: Math.PI, look, sex: 'm', kind: 'security', age: '30s', body: { height: 1, width: 1 } });
    if (!p || !p.group) return null; // crowd models not loaded yet
    person = p; model = p.model || guardModelFor(p);
    if (model && model.sex === 'm') break;
    // A female rig was picked: discard it (its group was never added
    // to the yard) and roll again - the guards are addressed as
    // gentlemen in the bluff.
  }
  const g = person.group;
  g.name = gname;
  // A guard must never be frustum-culled: his marker sprite rendered
  // while his meshes were culled away on the live check (one guard
  // figure invisible, marker floating). makeRiggedPerson sets this
  // too; belt and braces for the guard line.
  g.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  mission2.add(g);
  // From here on the group is in the yard: every step is guarded so
  // a throw can never leave an orphan figure standing at the post
  // while the patrol drives a different one. The entry is returned
  // whatever succeeded.
  let measuredRigYaw = null, marker = null;
  try { placeHuman(g, gname, gx, gz, Math.PI, g.scale.y || 1); } catch (e) { g.position.set(gx, 0, gz); }
  // faceYaw rides on the rig: the Atlas crowd rigs face -Z in their
  // own space (faceYaw PI), the Casual rig faces +Z (0). Measured
  // from the rig's own face features when they exist, with the
  // layout table value as the fallback.
  try { measuredRigYaw = measureGuardFaceYaw(g); } catch (e) { measuredRigYaw = null; }
  // Walk is already playing on the person's mixer (makeRiggedPerson
  // starts it at a random phase). Keep a handle on it plus the
  // matching Idle action so stand-down can crossfade instead of
  // marching in place.
  let walkAction = null, idleAction = null;
  try {
    const acts = person.mixer ? (person.mixer._actions || []) : [];
    walkAction = acts.length ? acts[0] : null;
    const idleClip = model ? THREE.AnimationClip.findByName(model.animations || [], 'Idle') : null;
    if (idleClip && person.mixer) idleAction = person.mixer.clipAction(idleClip);
  } catch (e) { walkAction = null; idleAction = null; }
  // The security kit (cap, SECURITY patch, badge, belt) goes on
  // before the marker sprite, so the kit's bounding box measures
  // the man, not the floating "!".
  const guardFaceYaw = measuredRigYaw === null ? (person.faceYaw || 0) : measuredRigYaw;
  dressGuardKit(g, guardFaceYaw === Math.PI ? -1 : 1, person);
  try {
    marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: guardMarkerTex, color: 0xffd166, transparent: true, depthWrite: false }));
    marker.scale.set(1.15, 1.15, 1); marker.position.set(0, 2.4, 0); marker.name = 'guardMarker';
    g.add(marker); guardMarkers.push(marker);
  } catch (e) { marker = null; }
  // If the Atlas image had not decoded when the look was applied,
  // the guard kept his factory colours; ensureGuards retries the
  // look once the image is ready (see the heal pass there). The Ara
  // security figure wears a baked uniform and has no Atlas image,
  // so he never waits on the heal.
  const lookPending = (model && !model.ara && !atlasImageReady(model)) ? { model, look } : null;
  return { group: g, baseX: gx, baseZ: gz, phase: Math.random() * 6, person, walkAction, idleAction, marker, faceYaw: guardFaceYaw, look, lookPending };
}
// Last-resort guard: a Caleb scan clone. The scan has no skeleton,
// so this guard can only glide on patrol - it exists so the yard is
// never guard-less (which would soft-lock Mission 2) if the crowd
// models fail to load. ensureGuards upgrades it to a rigged guard
// as soon as the crowd lands.
function buildStaticGuardEntry(gname, gx, gz) {
  if (!calebBase || !calebBase.group) return null;
  // Dark navy security uniform (the same navy as the rigged guards),
  // light enough to read against the dark yard at dusk (the old
  // near-black 0x1c1c22 made the guards invisible silhouettes on the
  // live checks).
  const dark = new THREE.MeshStandardMaterial({ color: 0x22345c, roughness: 0.85, metalness: 0.02 });
  const g = calebBase.group.clone(true);
  g.name = gname;
  g.traverse(o => { if (o.isMesh && o.material && o.material.name && o.material.name.indexOf('casualsuit') !== -1) o.material = dark; });
  // A guard must never be frustum-culled (see buildRiggedGuardEntry).
  g.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  stripCalebKit(g); // drop Caleb's cap, brim and badge (by name - see above)
  mission2.add(g); placeHuman(g, gname, gx, gz, Math.PI, calebBase.scale);
  // faceYaw is MEASURED from the clone's own face geometry (see
  // measureGuardFaceYaw): the scan faces +Z, so the measured value
  // is 0 and a plain atan2 yaw points him at his target with no
  // offset. Measuring keeps the visual face correct even if the
  // served model file differs.
  const measuredYaw = measureGuardFaceYaw(g);
  // The same security kit as the rigged guards (cap, SECURITY patch,
  // badge, belt), dressed before the marker sprite is added.
  dressGuardKit(g, measuredYaw === Math.PI ? -1 : 1);
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: guardMarkerTex, color: 0xffd166, transparent: true, depthWrite: false }));
  marker.scale.set(1.15, 1.15, 1); marker.position.set(0, 2.4, 0); marker.name = 'guardMarker';
  g.add(marker); guardMarkers.push(marker);
  return { group: g, baseX: gx, baseZ: gz, phase: Math.random() * 6, marker, static: true, faceYaw: measuredYaw === null ? 0 : measuredYaw, look: Object.assign({}, GUARD_LOOKS[gname] || GUARD_LOOKS.guard1) };
}
// Build one substation guard at his post: a walking rigged guard
// whenever the crowd models are loaded, else (only when allowStatic)
// a Caleb scan clone so the yard is never empty. Returns true on
// success.
function buildOneGuard(gname, gx, gz, allowStatic) {
  try {
    // One figure per post, by construction: drop any stale same-name
    // group already in the yard before adding the new one, so a
    // retry or a double build can never leave an orphan figure
    // standing at the post while the patrol drives a different one.
    for (const child of [...mission2.children]) {
      if (child.name === gname && !guardPatrol.some(gp => gp.group === child)) mission2.remove(child);
    }
    const entry = buildRiggedGuardEntry(gname, gx, gz) || (allowStatic ? buildStaticGuardEntry(gname, gx, gz) : null);
    if (!entry) return false;
    guardPatrol.push(entry);
    return true;
  } catch (e) { return false; }
}
// Both guards must always stand in the yard. The two spawn paths
// (walking rigged guards once the crowd models land, Caleb scan
// clones as the last resort) used to guard on guardPatrol.length,
// so ONE failed spawn in either path left a single guard forever -
// the live check found one guard in the yard. Top the line up to
// two from whichever source is ready, retrying a failed build once.
function ensureGuards() {
  // One patrol entry per guard name: a double build (retry after a
  // throw past the push) would leave two entries for one post, and
  // the patrol loop would drive both figures. Drop the extras and
  // take their groups out of the yard.
  for (let i = guardPatrol.length - 1; i >= 0; i--) {
    const name = guardPatrol[i].group && guardPatrol[i].group.name;
    if (guardPatrol.findIndex(gp => gp.group && gp.group.name === name) !== i) {
      try { mission2.remove(guardPatrol[i].group); } catch (e) { /* ignore */ }
      guardPatrol.splice(i, 1);
    }
  }
  for (const [gname, gx, gz] of [['guard1', -3.5, 2], ['guard2', 3.5, 2]]) {
    if (guardPatrol.some(gp => gp.group && gp.group.name === gname)) continue;
    if (!buildOneGuard(gname, gx, gz, false)) buildOneGuard(gname, gx, gz, false);
  }
  // Upgrade any static scan-clone guard to a walking rigged guard
  // once the crowd models are in: the scan has no skeleton, so a
  // scan guard can only glide along the patrol line. The
  // replacement is built first; the static figure is swapped out
  // only on success, so a failed upgrade never empties the post.
  for (let i = guardPatrol.length - 1; i >= 0; i--) {
    const gp = guardPatrol[i];
    if (!gp.static || !gp.group) continue;
    const entry = buildRiggedGuardEntry(gp.group.name, gp.baseX, gp.baseZ);
    if (!entry) continue;
    try { mission2.remove(gp.group); } catch (e) { /* ignore */ }
    for (let j = humans.length - 1; j >= 0; j--) if (humans[j].group === gp.group) humans.splice(j, 1);
    const hi = humanGroups.indexOf(gp.group); if (hi !== -1) humanGroups.splice(hi, 1);
    if (gp.marker) { const mi = guardMarkers.indexOf(gp.marker); if (mi !== -1) guardMarkers.splice(mi, 1); }
    guardPatrol[i] = entry;
  }
  // Orphan sweep: a guard figure in the yard that is not on the
  // patrol list would stand at its post forever, never patrolling
  // and never facing the player (the live check saw a stationary
  // guard facing north while the patrol line worked). Remove any
  // guard-named group the patrol does not own.
  try {
    for (const child of [...mission2.children]) {
      if ((child.name === 'guard1' || child.name === 'guard2') && !guardPatrol.some(gp => gp.group === child)) mission2.remove(child);
    }
  } catch (e) { /* ignore */ }
  // Visibility by construction: both figures shown, no mesh left
  // frustum-culled (meshes added later - expression pivots, kit -
  // get the same treatment the build paths apply).
  for (const gp of guardPatrol) {
    try {
      gp.group.visible = true;
      gp.group.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
      // Look heal: a guard built before his Atlas image decoded kept
      // the factory colours (applyLook is a no-op until then), which
      // left him pale and out of uniform. Retry the security look
      // once the image is ready.
      if (gp.lookPending && atlasImageReady(gp.lookPending.model)) {
        applyLook(gp.group, gp.lookPending.model, gp.lookPending.look);
        gp.lookPending = null;
      }
    } catch (e) { /* ignore */ }
  }
}
// Guards are rigged crowd people: when the crowd models land, top
// the guard line up (and upgrade any static stand-in).
try { onCrowdReady(() => { try { ensureGuards(); } catch (e) { /* guards are best effort */ } }); } catch (e) { /* ignore */ }
async function loadHumans() {
  const loader = new GLTFLoader();
  // Each model load races a 30 s timeout, as in Act I: a network request
  // that hangs (never resolves, never rejects) would otherwise stall this
  // await forever and leave the game stuck on "Loading characters..." with
  // no way forward. The models load IN PARALLEL and the act starts right
  // away: the loading screen no longer waits on the characters, so a slow
  // fetch can never hold the player past the 30 s rule. A model that
  // misses its first attempt is retried in the background (the Act I
  // retryHumanLater pattern) and streams in when it lands; only a model
  // that fails every attempt is reported, and the game continues without
  // them.
  const loadWithTimeoutMs = (file, ms) => Promise.race([
    loader.loadAsync(file),
    new Promise((_, reject) => setTimeout(() => reject(new Error('load timed out after 30s')), ms))
  ]);
  // Speaking gestures and jaw morphs use the loaded models: re-register
  // after each arrival so a late character speaks and moves like the rest.
  const afterHuman = () => {
    try { registerHumans(humans); } catch (e) { /* gestures are best effort */ }
    try { registerLipSyncHumans(humans); } catch (e) { /* lip-sync is best effort */ }
  };
  const addJade = (jade) => {
    const jg = jade.scene; jg.name = 'jade';
    const jb = new THREE.Box3().setFromObject(jg); const js = new THREE.Vector3(); jb.getSize(js);
    const jscale = 1.68 / js.y; jg.scale.setScalar(jscale);
    const jb2 = new THREE.Box3().setFromObject(jg); jg.position.y = -jb2.min.y;
    mission1.add(jg); placeHuman(jg, 'jade', -2.8, 6, Math.PI, jscale);
    afterHuman();
  };
  const addCaleb = (caleb) => {
    const cg = caleb.scene; cg.name = 'caleb';
    const cb = new THREE.Box3().setFromObject(cg); const cs = new THREE.Vector3(); cb.getSize(cs);
    const cscale = 1.68 / cs.y; cg.scale.setScalar(cscale);
    const cb2 = new THREE.Box3().setFromObject(cg); cg.position.y = -cb2.min.y;
    // Navy recolour + cap + badge, as in Act I.
    const navy = new THREE.MeshStandardMaterial({ color: 0x1a3a5a, roughness: 0.85, metalness: 0.02 });
    cg.traverse(o => { if (o.isMesh && o.material && o.material.name && o.material.name.indexOf('casualsuit') !== -1) o.material = navy; });
    const capMat = new THREE.MeshStandardMaterial({ color: 0x16283f, roughness: 0.7 });
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.13, 0.07, 16), capMat);
    crown.position.set(0, 1.81, 0); crown.castShadow = true; crown.name = 'calebCap'; cg.add(crown);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.012, 0.1), new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.3 }));
    brim.position.set(0, 1.775, 0.13); brim.name = 'calebBrim'; cg.add(brim);
    const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.01, 12), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.25 }));
    badge.rotation.x = Math.PI / 2; badge.position.set(-0.09, 1.32, 0.17); badge.name = 'calebBadge'; cg.add(badge);
    calebBase = { group: cg, scale: cscale };
    mission1.add(cg); placeHuman(cg, 'caleb', 2.8, 6, Math.PI, cscale);
    // Derrick Shaw and the two substation guards reuse Caleb's scan with
    // new coats (cloned groups, recoloured materials) - a prototype
    // stand-in, the script's Derrick is a man in his 60s in a dark suit.
    const grey = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, roughness: 0.85, metalness: 0.02 });
    const derrick = calebBase.group.clone(true);
    derrick.name = 'derrick';
    derrick.traverse(o => { if (o.isMesh && o.material && o.material.name && o.material.name.indexOf('casualsuit') !== -1) o.material = grey; });
    stripCalebKit(derrick);
    mission3.add(derrick); placeHuman(derrick, 'derrick', 0, -6, 0, calebBase.scale);
    // Stand the guard line up (or top it up if the crowd-rig
    // stand-ins already built one): ensureGuards builds any missing
    // guard from this scan, so a slow Caleb fetch can neither double
    // the line nor leave it one short.
    ensureGuards();
    afterHuman();
  };
  // Retry a missed model in the background: two more attempts, the first
  // after 2 s and the second 5 s after that, each with a 60 s race. The
  // game has already started by then, so a slow retry never blocks the
  // player. Only if every attempt fails is the player told.
  const retryLater = (file, addFn, name) => {
    let attempt = 0;
    const tryOnce = async () => {
      attempt++;
      try {
        const gltf = await loadWithTimeoutMs(file, 60000);
        addFn(gltf);
      } catch (e) {
        if (attempt < 2) setTimeout(tryOnce, 5000);
        else { try { toast(name + ' could not be loaded - the game continues without them.'); } catch (e2) { /* toast is best effort */ } }
      }
    };
    setTimeout(tryOnce, 2000);
  };
  const loadOne = async (file, addFn, name) => {
    try {
      const gltf = await loadWithTimeoutMs(file, 30000);
      addFn(gltf);
    } catch (e) {
      retryLater(file, addFn, name);
    }
  };
  // Start the act now; the characters stream in behind it. The scene,
  // the rental car and the objectives are all ready without the models,
  // and nothing in the arrival reads the human groups directly.
  document.getElementById('loading').classList.add('hidden');
  startArrival();
  loadOne('models/jade.glb', addJade, 'Jade');
  loadOne('models/caleb.glb', addCaleb, 'Caleb');
}

// ---------- Mission 1: The Delaware Line (Rondout Reservoir) ----------
let waterMesh;
// The valve room, inside the control station (the station building is a
// solid box, so the room is built as its own enclosed space within the
// building footprint: x -4 to 4, z -6 to -1, 3.2 high). The front wall
// has a doorway that lines up with the station door outside. The player
// enters through the door, walks to a valve wheel, and the pressure
// controls open when he reaches the valves. The same station door takes
// him back outside, and the sabotage device hides under the staircase
// inside the room.
function buildValveRoom() {
  const room = new THREE.Group(); mission1.add(room);
  // Underground chamber beneath the skyscraper: bare concrete walls,
  // cool industrial light, no windows. The player reaches it by going
  // down from the tower entrance (the door teleports him in, as before);
  // the stairs by the entrance wall are the flight he came down.
  const wallMat = stdMat({ color: 0x5f5f5c, roughness: 0.95 });
  const mk = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
    m.position.set(x, y, z); m.receiveShadow = true; room.add(m); return m;
  };
  // Floor and ceiling.
  mk(8, 0.1, 5, 0, 0.05, -3.5);
  mk(8, 0.1, 5, 0, 3.25, -3.5);
  // Back, left and right walls.
  mk(8, 3.2, 0.15, 0, 1.6, -6);
  mk(0.15, 3.2, 5, -4, 1.6, -3.5);
  mk(0.15, 3.2, 5, 4, 1.6, -3.5);
  // Front wall in two segments plus a lintel, leaving a doorway 1.2 wide.
  mk(3.4, 3.2, 0.15, -2.3, 1.6, -1);
  mk(3.4, 3.2, 0.15, 2.3, 1.6, -1);
  mk(1.2, 1.0, 0.15, 0, 2.7, -1);
  // Cool industrial lights and a caged ceiling fixture.
  const l1 = new THREE.PointLight(0xd8e8ff, 0.9, 9); l1.position.set(0, 2.8, -2.5); room.add(l1);
  const l2 = new THREE.PointLight(0xd8e8ff, 0.7, 9); l2.position.set(0, 2.8, -5); room.add(l2);
  // A small light over the gauge panel, so the needles, brass rims and
  // valve wheels read clearly even though the dial faces are unlit.
  const gl = new THREE.PointLight(0xd8e8ff, 0.8, 7); gl.position.set(0, 3.0, -4.6); room.add(gl);
  const fix = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.3), new THREE.MeshStandardMaterial({ color: 0x2a2a2a, emissive: 0xd8e8ff, emissiveIntensity: 1.2 }));
  fix.position.set(0, 3.15, -3.5); room.add(fix);
  // VALVE ROOM sign on the INTERIOR face of the front wall, centred over
  // the doorway but small (1.5 m wide) and set 0.65 m into the room
  // (z -1.65): at the old z -1.25 the wall segment beside the doorway
  // crossed its text from the oblique valve viewpoints, and at the old
  // 2.4 m width it clipped at the screen edge, the lintel and the
  // ceiling from every inside viewpoint. Here the whole text reads
  // from the valves, the room centre and both corners. (The EXIT sign
  // keeps the west wall segment.)
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('VALVE ROOM', '#2a2118', '#ffd166', 'UNDERGROUND - LEVEL B1'), transparent: true, depthWrite: false }));
  sign.scale.set(1.5, 0.37, 1); sign.position.set(0, 2.5, -1.65); room.add(sign);
  // A second VALVE ROOM sign on the back wall, above the gauges: the
  // front-wall sign sits behind the entry camera, so the player never
  // faced it. It hangs in FRONT of the back pipe main (the main runs
  // at z -5.7, y 3.08 and crossed both text bands at the old z -5.85,
  // so it read "VE ROOM / ROUND") and just above the gauge labels,
  // clear of the ceiling. It reads whole from the door and the valves.
  const signBack = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('VALVE ROOM', '#2a2118', '#ffd166', 'UNDERGROUND - LEVEL B1'), transparent: true, depthWrite: false }));
  signBack.scale.set(1.5, 0.3, 1); signBack.position.set(0, 2.98, -5.4); room.add(signBack);
  // One door only in this doorway: the station door slab outside is the
  // single front door, and it works both ways (in with the key, out
  // from inside without it). There used to be a second slab here, the
  // EXIT door, 0.4 m behind the station door in the same doorway; it
  // is gone. The green EXIT sign stays, so the way out is still marked.
  const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.35), new THREE.MeshStandardMaterial({ color: 0x0a3a0a, emissive: 0x2aff7a, emissiveIntensity: 0.9 }));
  // On the interior face of the front wall, left of the door, facing
  // into the room (rotation.y = PI): it used to sit at z -1.05, inside
  // the wall itself, so it was invisible from both sides.
  exitSign.position.set(-1.9, 2.3, -1.25); exitSign.rotation.y = Math.PI; room.add(exitSign);
  // Exposed pipes run along the ceiling from the entrance wall to the
  // back wall, then drop down to feed the three valves: the water comes
  // straight from the dam, through the tower, down into this chamber.
  // The ceiling runs sit in the GAPS between the gauge labels (x -1.5
  // and 1.5), not over the valves: a run over a valve crossed its label
  // at the label's own height and split it ("RESI...TIAL"), because the
  // runs span the whole room at the labels' height. The labels sit at
  // x -3, 0 and 3, so the gaps between them are the only clear lanes.
  // A single main along the back wall joins the runs to the drops.
  // The drops sit 0.8 m WEST of each valve (x -3.8, -0.8, 2.2), not
  // on the valve's own x: a drop on the valve's x ran straight down
  // in front of its gauge and wheel and hid them. Off to the side,
  // each drop lands on the west end of its valve's horizontal pipe
  // and the gauge, the wheel, the sight tube and the PSI readout are
  // all clear of it and clickable. The drops and the back-wall main
  // sit BEHIND the labels (z -5.7, labels at z -5.35), so the labels
  // draw over them and read whole.
  const chamberPipeMat = stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.35 });
  // The runs and the back main sit high (y 3.08, against the ceiling):
  // at the old y 2.95 they crossed the gauge labels' tops from the
  // door view, because the runs span the whole room at label height.
  for (const px of [-1.5, 1.5]) {
    const run = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.7, 12), chamberPipeMat);
    run.rotation.x = Math.PI / 2; run.position.set(px, 3.08, -3.35); run.castShadow = true; room.add(run);
  }
  const backMain = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 7.6, 12), chamberPipeMat);
  backMain.rotation.z = Math.PI / 2; backMain.position.set(0, 3.08, -5.7); backMain.castShadow = true; room.add(backMain);
  for (const px of [-3.8, -0.8, 2.2]) {
    const drop = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 2.4, 12), chamberPipeMat);
    drop.position.set(px, 1.75, -5.7); drop.castShadow = true; room.add(drop);
  }
  // The flight of stairs down from the tower: eight steps along the
  // right wall, from a landing by the entrance door down to the floor.
  // A dark doorway at the top landing is the door he came down through.
  const stairMat = stdMat({ color: 0x4a4a48, roughness: 0.95 });
  for (let i = 0; i < 8; i++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.3, 0.4), stairMat);
    step.position.set(3.3, 2.25 - i * 0.3, -1.5 - i * 0.35);
    step.castShadow = true; step.receiveShadow = true; room.add(step);
  }
  const landing = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.1, 0.8), stairMat);
  landing.position.set(3.3, 2.42, -1.2); landing.receiveShadow = true; room.add(landing);
  const stairDoor = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.1), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }));
  stairDoor.position.set(3.3, 1.9, -0.93); room.add(stairDoor);
  // The staircase is solid: the player walks around it, not through the
  // steps. The device hides under the flight, east of the steps, so this
  // box stops at the steps' east edge and never covers it.
  addBoxCollider(valveRoomColliders, 2.75, -4.15, 3.85, -1.3);
  // The back-wall pipework is solid too: the drops, valve wheels and
  // gauges all sit at z -5.7 (front surfaces at -5.48), but the walk
  // bounds let the player reach z -5.4, so in first person his eye
  // sat 0.08 m from the pipes and the near plane clipped into them
  // (the door was not even visible from the gauges). This strip stops
  // him at z -5.15, a third of a metre clear of every pipe, in first
  // and third person alike; the valves stay clickable from there.
  addBoxCollider(valveRoomColliders, -3.9, -6.05, 3.9, -5.5);
}
function enterValveRoom() {
  if (inValveRoom) return;
  inValveRoom = true;
  // Third person in the valve room, so the player sees himself at the valves.
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  camera.position.set(VALVE_ROOM_BOUNDS.pos[0], VALVE_ROOM_BOUNDS.pos[1], VALVE_ROOM_BOUNDS.pos[2]);
  // Sync the stored ground position too: without this the next frame's
  // beginPlayerFrame snaps the camera back to the spot outside the door
  // and the bounds clamp lands him just inside the doorway instead of
  // at the room spawn.
  try { setPlayerPos(VALVE_ROOM_BOUNDS.pos[0], VALVE_ROOM_BOUNDS.pos[2]); } catch (e) { /* ignore */ }
  state.yaw = VALVE_ROOM_BOUNDS.yaw; state.pitch = 0; camBounds = VALVE_ROOM_BOUNDS;
  // Objectives only move forward: re-entering after the hold and the
  // choice must keep the device objective struck through to it, not
  // reset the list to the balancing step (which read as the mission
  // un-finishing itself and needing a reload).
  setObjectives(OBJ1, state.waterStable ? 4 : 2);
  toast('Down in the valve chamber, under the tower - walk up to a valve wheel to open the pressure controls. Click the station door to go back outside.');
}
function exitValveRoom() {
  if (!inValveRoom) return;
  inValveRoom = false;
  // Leaving the room always closes its pressure controls. The key
  // pickup, the door walk-up and the other yard triggers are gated on
  // the valve modal being hidden, so a modal left open here would
  // silently kill every one of them outside with no feedback.
  try {
    valveOpen = false;
    valveReopenAt = Date.now() + 2500;
    if (valveTimer) { clearInterval(valveTimer); valveTimer = null; }
    document.getElementById('valveModal').classList.add('hidden');
  } catch (e) { /* ignore */ }
  camera.position.set(0, 1.7, 2);
  // Sync the stored ground position too: without this the next frame's
  // beginPlayerFrame snaps the player back to his spot inside the room,
  // within the door's walk-up radius, and the walk-up trigger sends him
  // straight back in - an exit loop that read as being trapped in the
  // valve room with movement dead (only Reset view escaped it).
  try { setPlayerPos(0, 2); } catch (e) { /* ignore */ }
  state.yaw = 0; state.pitch = 0; camBounds = VIEWS[1];
  toast('Back outside the station.');
}

// ---------- Rondout station, dam and water tower (Mission 1) ----------
// The water facility is an underground chamber beneath a skyscraper,
// piped directly from a dam, with the building standing around the dam.
// The player arrives by train at Rondout station at the south end and
// walks the dirt track north to the tower entrance.
function buildDamComplex() {
  const concrete = stdMat({ color: 0x8a8a84, roughness: 0.95 });
  const steel = stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.35 });
  // Concrete gravity dam wall on the west side, 28 m long, 9 m high,
  // with a wider base batter and a crest walkway with parapets.
  const wall = new THREE.Mesh(new THREE.BoxGeometry(2.5, 9, 28), concrete);
  wall.position.set(DAM_X, 4.5, 0); wall.castShadow = true; wall.receiveShadow = true; mission1.add(wall);
  const base = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 28), concrete);
  base.position.set(DAM_X, 1, 0); base.castShadow = true; base.receiveShadow = true; mission1.add(base);
  const crest = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.3, 28), concrete);
  crest.position.set(DAM_X, 9.15, 0); crest.castShadow = true; mission1.add(crest);
  for (const px of [-15.6, -12.4]) {
    const par = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.8, 28), concrete);
    par.position.set(px, 9.7, 0); par.castShadow = true; mission1.add(par);
  }
  // Abutments tying the dam ends into the banks.
  for (const az of [-15.5, 15.5]) {
    const ab = new THREE.Mesh(new THREE.BoxGeometry(4, 9, 3), concrete);
    ab.position.set(DAM_X, 4.5, az); ab.castShadow = true; mission1.add(ab);
  }
  // The reservoir held back behind the dam: a still sheet of water at
  // 7.6 m, just below the crest, with a far earth bank closing it.
  waterMesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 28), new THREE.MeshStandardMaterial({ color: 0x1a5a8a, roughness: 0.15, metalness: 0.3 }));
  waterMesh.rotation.x = -Math.PI / 2; waterMesh.position.set(-21, DAM_WATER_Y, 0); mission1.add(waterMesh);
  const berm = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 30), stdMat({ color: 0x4a5a34, roughness: 1 }));
  berm.position.set(-28.5, 1.5, 0); berm.castShadow = true; mission1.add(berm);
  // Spillway at the north end: water pours over the crest, down a
  // concrete chute on the dam face, into a plunge pool at the base.
  const chute = new THREE.Mesh(new THREE.BoxGeometry(0.25, 9, 1.6), concrete);
  chute.rotation.z = 0.262; chute.position.set(-11.75, 4.6, -11); chute.castShadow = true; mission1.add(chute);
  const spill = new THREE.Mesh(new THREE.BoxGeometry(0.06, 8.8, 1.4), new THREE.MeshStandardMaterial({ color: 0xcfe8ff, emissive: 0x9fd4ff, emissiveIntensity: 0.5, roughness: 0.2 }));
  spill.rotation.z = 0.262; spill.position.set(-11.6, 4.64, -11); mission1.add(spill);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(2.2, 20), new THREE.MeshStandardMaterial({ color: 0xbfe0ff, emissive: 0x7fb8e8, emissiveIntensity: 0.4, roughness: 0.2, transparent: true, opacity: 0.9 }));
  pool.rotation.x = -Math.PI / 2; pool.position.set(-10.4, 0.07, -11); mission1.add(pool);
  const foam = new THREE.Mesh(new THREE.CircleGeometry(1.4, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 }));
  foam.rotation.x = -Math.PI / 2; foam.position.set(-10.4, 0.08, -11); mission1.add(foam);
  // Three parallel steel pipes, 0.9 m across, run straight from the dam
  // base into the west face of the tower: the water is piped directly
  // from the dam to the facility, and down to the underground chamber.
  for (const pz of [-3, -5, -7]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 5.75, 16), steel);
    pipe.rotation.z = Math.PI / 2; pipe.position.set(-9.9, 0.9, pz); pipe.castShadow = true; mission1.add(pipe);
    const intake = new THREE.Mesh(new THREE.BoxGeometry(1, 1.2, 1.2), concrete);
    intake.position.set(-12.9, 0.9, pz); intake.castShadow = true; mission1.add(intake);
    const collar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.2, 1.2), steel);
    collar.position.set(-7, 0.9, pz); collar.castShadow = true; mission1.add(collar);
    const support = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.45, 0.3), concrete);
    support.position.set(-10, 0.225, pz); mission1.add(support);
    for (const fx of [-12.6, -7.2]) {
      const flange = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.06, 8, 20), steel);
      flange.rotation.y = Math.PI / 2; flange.position.set(fx, 0.9, pz); mission1.add(flange);
    }
  }
}
function buildWaterTower() {
  // The skyscraper the facility sits under: a solid lobby at ground
  // level with the entrance door, and a setback glass tower above it,
  // 14 m wide and about 40 m tall. The front face stays at z -0.75,
  // so the entrance door and the key hook keep their exact positions
  // on the lobby face.
  box(mission1, 14, 4.5, 12, 0x2e3a44, 0, 2.25, -6.75, null, { color: 0x2e3a44, roughness: 0.6, metalness: 0.3 });
  // The lobby is a solid box: its front and side faces are walls the
  // player walks against, not through. The front wall leaves the
  // 1.2-wide doorway open (the shut station door slab blocks it until
  // it swings open). The side walls only run over the reachable z
  // range: the dam side is beyond the view bounds.
  addBoxCollider(mission1Colliders, -7, -0.95, -0.6, -0.55);
  addBoxCollider(mission1Colliders, 0.6, -0.95, 7, -0.55);
  addBoxCollider(mission1Colliders, -7.2, -6, -6.8, -0.75);
  addBoxCollider(mission1Colliders, 6.8, -6, 7.2, -0.75);
  const palette = skyFacadePalette(0.35, false);
  const tower = makeSkyscraper('setback', 13, 35, 11, palette[0]);
  tower.position.set(0, 4.5, -6.75);
  mission1.add(tower);
  // Glass canopy over the entrance door and a red beacon on the roof.
  box(mission1, 4, 0.15, 1.5, 0x3a3f44, 0, 3.1, -0.1, null, { color: 0x3a3f44, roughness: 0.7, metalness: 0.2 });
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff4444 }));
  beacon.position.set(0, 40.1, -6.75); mission1.add(beacon);
}
function buildRondoutStation() {
  // Rondout station at the south end: a ground-level track with a
  // two-car commuter train, a raised concrete platform alongside it,
  // and a RONDOUT sign. The player spawns on the platform facing the
  // train (south), steps off through the open car door, and takes the
  // rental car north to the facility. Everything here is built in
  // station-local coordinates inside stationGroup (300 m south of
  // the facility, see STATION_DZ).
  const concrete = stdMat({ color: 0x8a8a86, roughness: 0.95 });
  // Station ground: the facility's 60x60 field only covers z -30 to
  // 30, so the station needs its own grass patch under the platform,
  // the track and the rental pull-off.
  const stnGround = new THREE.Mesh(new THREE.PlaneGeometry(60, 40), stdMat({ color: 0x4a5a34, roughness: 1 }));
  stnGround.rotation.x = -Math.PI / 2; stnGround.position.set(0, 0, 12); stnGround.receiveShadow = true; stationGroup.add(stnGround);
  // Platform: 24 m long, 2.6 m wide, 0.15 m high, top at y 0.15.
  const platform = new THREE.Mesh(new THREE.BoxGeometry(24, 0.15, 2.6), concrete);
  platform.position.set(0, 0.075, 12.3); platform.receiveShadow = true; stationGroup.add(platform);
  // Yellow safety line along the platform edge.
  const edgeLine = new THREE.Mesh(new THREE.BoxGeometry(24, 0.02, 0.3), new THREE.MeshStandardMaterial({ color: 0xd8b13a, roughness: 0.8 }));
  edgeLine.position.set(0, 0.16, 11.2); stationGroup.add(edgeLine);
  // Shelter: four posts, a flat canopy roof, and a bench.
  const postMat = stdMat({ color: 0x3a3f44, metalness: 0.6, roughness: 0.4 });
  for (const [px, pz] of [[-8.8, 11.4], [-5.2, 11.4], [-8.8, 13.2], [-5.2, 13.2]]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.6, 8), postMat);
    post.position.set(px, 1.45, pz); post.castShadow = true; stationGroup.add(post);
  }
  const shelterRoof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.1, 2.4), stdMat({ color: 0x2a4a6a, roughness: 0.6, metalness: 0.3 }));
  shelterRoof.position.set(-7, 2.8, 12.3); shelterRoof.castShadow = true; stationGroup.add(shelterRoof);
  const benchSeat = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.5), stdMat({ color: 0x6a4a30, roughness: 0.9 }));
  benchSeat.position.set(-7, 0.62, 12.5); stationGroup.add(benchSeat);
  const benchBack = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.5, 0.08), stdMat({ color: 0x6a4a30, roughness: 0.9 }));
  benchBack.position.set(-7, 0.9, 12.72); stationGroup.add(benchBack);
  // RONDOUT station sign above the platform, near the middle of the
  // platform sightline so it reads whole from the spawn and the track.
  // Shifted east and narrowed: from north-facing platform views its
  // left letters sat behind the 320px left HUD panel.
  const stnSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('RONDOUT', '#1a2a44', '#ffd166', 'DELAWARE AQUEDUCT - 6 AM'), transparent: true, depthWrite: false }));
  stnSign.scale.set(4.0, 1.0, 1); stnSign.position.set(5.0, 3.4, 12.3); stationGroup.add(stnSign);
  // Track bed, rails and sleepers running east-west.
  const bed = new THREE.Mesh(new THREE.BoxGeometry(34, 0.12, 3.4), stdMat({ color: 0x4a4a48, roughness: 1 }));
  bed.position.set(0, 0.06, 15.3); bed.receiveShadow = true; stationGroup.add(bed);
  for (const rz of [14.6, 16.0]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(34, 0.12, 0.12), stdMat({ color: 0x9aa2a8, metalness: 0.9, roughness: 0.3 }));
    rail.position.set(0, 0.18, rz); stationGroup.add(rail);
  }
  for (let x = -16; x <= 16; x += 1.1) {
    const tie = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.08, 2.4), stdMat({ color: 0x3a2f24, roughness: 1 }));
    tie.position.set(x, 0.12, 15.3); stationGroup.add(tie);
  }
  // The train as a bullet train: smooth white bodies, a green stripe, a
  // continuous dark window band with the lit windows on it, a tapered
  // nose at the east (cab) end with a windshield sleeve and headlights,
  // and a shorter tapered tail at the west end with a red tail band.
  // Bogies, wheels, sliding doors and the open centre door are unchanged.
  const bodyMat = stdMat({ color: 0xf2f4f6, roughness: 0.35, metalness: 0.3 });
  const stripeMat = stdMat({ color: 0x1e6b41, roughness: 0.45, metalness: 0.25 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x201808, emissive: 0xffd166, emissiveIntensity: 0.9, roughness: 0.2, metalness: 0.3 });
  const darkGlassMat = new THREE.MeshStandardMaterial({ color: 0x0e1a24, roughness: 0.1, metalness: 0.4 });
  const train = new THREE.Group();
  for (const carX of [-3.9, 3.9]) {
    const car = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(7.4, 2.8, 2.6), bodyMat);
    body.position.y = 2.1; body.castShadow = true; car.add(body);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(7.42, 0.5, 2.62), stripeMat);
    stripe.position.y = 1.35; car.add(stripe);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.15, 2.4), stdMat({ color: 0xeef1f3, roughness: 0.6 }));
    roof.position.y = 3.55; car.add(roof);
    const winBand = new THREE.Mesh(new THREE.BoxGeometry(7.44, 0.9, 2.62), darkGlassMat);
    winBand.position.y = 2.4; car.add(winBand);
    for (const wx of [-2.6, -1.7, 1.7, 2.6]) {
      for (const wz of [1.32, -1.32]) {
        const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.8), glassMat);
        win.position.set(wx, 2.4, wz);
        if (wz < 0) win.rotation.y = Math.PI;
        car.add(win);
      }
    }
    // Sliding doors on the platform side, one at each car centre.
    if (carX < 0) {
      // Open: the two panels slid apart, warm light spilling out.
      for (const dx of [-0.68, 0.68]) {
        const panel = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.1, 0.08), stdMat({ color: 0x9aa2a8, roughness: 0.5, metalness: 0.5 }));
        panel.position.set(dx, 1.75, -1.28); car.add(panel);
      }
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.0), new THREE.MeshStandardMaterial({ color: 0x201808, emissive: 0xffd166, emissiveIntensity: 1.4 }));
      glow.position.set(0, 1.75, -1.34); car.add(glow);
    } else {
      const door = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.1, 0.08), stdMat({ color: 0x9aa2a8, roughness: 0.5, metalness: 0.5 }));
      door.position.set(0, 1.75, -1.28); car.add(door);
      const doorWin = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.7), glassMat);
      doorWin.position.set(0, 2.1, -1.33); car.add(doorWin);
    }
    // Bogies and wheels underneath, wheels resting on the rails.
    for (const bx of [-2.4, 2.4]) {
      const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 2.2), stdMat({ color: 0x1a1d20, roughness: 0.8 }));
      bogie.position.set(bx, 0.7, 0); car.add(bogie);
      for (const [wx, wz] of [[-0.6, -0.8], [0.6, -0.8], [-0.6, 0.8], [0.6, 0.8]]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.15, 12), stdMat({ color: 0x111111, roughness: 0.9 }));
        wheel.rotation.x = Math.PI / 2; wheel.position.set(bx + wx, 0.59, wz); car.add(wheel);
      }
    }
    car.position.set(carX, 0, 15.3);
    train.add(car);
  }
  // Nose: tapered cone pointing east (+x), 3.0 m long, base radius 1.3
  // matching the 2.6 m body depth, with a dark windshield sleeve on its
  // upper slope and headlights near the tip. The flat cab windshield and
  // the end-face lamps are gone: they sat inside the nose base.
  const nose = new THREE.Mesh(new THREE.ConeGeometry(1.3, 3.0, 24), bodyMat);
  nose.rotation.z = -Math.PI / 2; nose.position.set(9.1, 2.1, 15.3); nose.castShadow = true; train.add(nose);
  const noseShield = new THREE.Mesh(new THREE.CylinderGeometry(0.59, 1.11, 1.2, 24, 1, true, -Math.PI / 2 - 0.95, 1.9), darkGlassMat);
  noseShield.rotation.z = -Math.PI / 2; noseShield.position.set(8.7, 2.1, 15.3); train.add(noseShield);
  for (const hz of [14.85, 15.75]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), new THREE.MeshBasicMaterial({ color: 0xfff2c0 }));
    lamp.position.set(9.3, 1.9, hz); train.add(lamp);
  }
  // Tail: shorter tapered cone pointing west (-x), 2.0 m long, with a red
  // tail band near its tip. The old end-face tail lamps are gone: they
  // sat inside the tail cone base.
  const tail = new THREE.Mesh(new THREE.ConeGeometry(1.3, 2.0, 24), bodyMat);
  tail.rotation.z = Math.PI / 2; tail.position.set(-8.6, 2.1, 15.3); tail.castShadow = true; train.add(tail);
  const tailBand = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.18, 16), new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 1.4 }));
  tailBand.rotation.z = Math.PI / 2; tailBand.position.set(-9.3, 2.1, 15.3); train.add(tailBand);
  stationGroup.add(train);
}

function buildMission1() {
  // Ground: grassy upstate field, dirt track to the station.
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), stdMat({ color: 0x4a5a34, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; mission1.add(ground);
  const track = new THREE.Mesh(new THREE.PlaneGeometry(3, 24), stdMat({ color: 0x6a5a44, roughness: 1 }));
  track.rotation.x = -Math.PI / 2; track.position.set(0, 0.02, 2); track.receiveShadow = true; mission1.add(track);
  // The dam, the pipes and the skyscraper: one connected water complex.
  // The reservoir is held back behind the dam wall to the west, and
  // three steel pipes run straight from the dam base into the tower.
  buildDamComplex();
  buildWaterTower();
  // Rondout station at the south end: the train he arrived on.
  buildRondoutStation();
  // Parking lot in front of the skyscraper lobby, east of the dirt
  // track, so the player's car has a marked space at the facility.
  buildParkingLot(mission1, PARKING[1].cx, PARKING[1].cz, PARKING[1].carX);
  // The area sign names this part of New York on arrival: a real board
  // hung flat on the lobby wall, not on pipes in front of it. The lobby
  // face is only 4.5 m high, so the board is the short 1.0 m one at
  // y 3.84, above the entrance canopy and under the roofline. Shifted
  // west to x -3 so it never overlaps the RONDOUT DAM sign on the same
  // face. The wall face is z -0.75, so z -0.67 puts the backing box
  // just proud of the wall, the same offset the arrival boards use.
  const m1Board = makeWallBoard('RONDOUT - UPSTATE NEW YORK', '', 7, 1.0);
  m1Board.name = 'areaSign'; m1Board.userData.areaName = 'RONDOUT - UPSTATE NEW YORK';
  m1Board.position.set(-3.0, 3.84, -0.67); mission1.add(m1Board);
  // The station door hangs in a hinge group at its left edge, so it can
  // swing open instead of vanishing when the player enters. The slab,
  // the raised panels and the brass lever handles on both faces all ride
  // on the hinge. Each lever sits in its own pivot group at the plate,
  // so touching a handle turns the lever down (90 to 180 degrees)
  // before the door swings.
  stationDoorHinge = new THREE.Group();
  stationDoorHinge.position.set(-0.6, 0, -0.68);
  mission1.add(stationDoorHinge);
  stationLeverPivots = []; stationDoorHandleParts = [];
  window._stationDoor = box(stationDoorHinge, 1.2, 2.2, 0.15, 0x2a2118, 0.6, 1.1, 0, 'stationDoor');
  const stationHandleMat = new THREE.MeshStandardMaterial({ color: 0xd8b13a, metalness: 0.9, roughness: 0.25 });
  for (const sz of [1, -1]) {
    const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 16), stationHandleMat);
    plate.rotation.x = Math.PI / 2;
    plate.position.set(1.05, 1.05, sz * 0.085);
    plate.name = 'stationDoor'; plate.userData.clickable = true;
    stationDoorHinge.add(plate); stationDoorHandleParts.push(plate);
    const pivot = new THREE.Group();
    pivot.position.set(1.05, 1.05, sz * 0.085);
    stationDoorHinge.add(pivot); stationLeverPivots.push(pivot);
    const lever = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.035), stationHandleMat);
    lever.position.set(-0.08, 0, sz * 0.03);
    lever.name = 'stationDoor'; lever.userData.clickable = true;
    pivot.add(lever); stationDoorHandleParts.push(lever);
  }
  const stationPanelMat = new THREE.MeshStandardMaterial({ color: 0x3a2c1e, roughness: 0.6 });
  for (const py of [1.7, 0.65]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.02), stationPanelMat);
    sp.position.set(0.6, py, 0.09); stationDoorHinge.add(sp);
  }
  // Generous invisible click target in front of the door: the door itself
  // is a thin dark slab, so a click slightly off it would otherwise miss
  // and the player could never enter the valve room.
  const doorHit = new THREE.Mesh(new THREE.BoxGeometry(2.6, 3, 1.2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  doorHit.position.set(0, 1.4, -0.5); doorHit.name = 'stationDoor'; doorHit.userData.clickable = true; mission1.add(doorHit);
  window._stationDoorHit = doorHit;
  // The station key hangs on a hook beside the door, with a gold glow
  // and a floating label, so the player can find it before he needs
  // the door. Clicking it (or walking up to it) picks it up, and the
  // door unlocks. The key is always here, so the player can never get
  // stuck at the locked door. The key parts are unlit bright gold and
  // oversized: as a small lit-metal key on a dark wall it was never
  // visually located on the live checks (the wall read as bare). The
  // hook itself is a permanent wall fixture (plate + curved hook on
  // the lobby face), separate from the key group, so the hook is
  // still there to see after the key has been taken.
  const hookMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.85, roughness: 0.35 });
  const hookPlate = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.34, 0.04), hookMat);
  hookPlate.position.set(1.5, 1.82, -0.73); hookPlate.name = 'stationKeyHook'; mission1.add(hookPlate);
  const hookCurve = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.022, 8, 16, Math.PI * 1.35), hookMat);
  hookCurve.position.set(1.5, 1.74, -0.66); hookCurve.rotation.set(0, Math.PI / 2, Math.PI * 0.82); hookCurve.name = 'stationKeyHook'; mission1.add(hookCurve);
  const hookArm = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.12, 8), hookMat);
  hookArm.rotation.x = Math.PI / 2; hookArm.position.set(1.5, 1.74, -0.7); hookArm.name = 'stationKeyHook'; mission1.add(hookArm);
  const keyGroup = new THREE.Group();
  const keyMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
  const keyRing = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.05, 8, 20), keyMat);
  keyRing.position.set(0, 0.18, 0); keyGroup.add(keyRing);
  const keyStem = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.06), keyMat);
  keyStem.position.set(0.1, -0.14, 0); keyGroup.add(keyStem);
  const keyTooth = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.07, 0.06), keyMat);
  keyTooth.position.set(0.17, -0.3, 0); keyGroup.add(keyTooth);
  const keyGlow = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
  keyGroup.add(keyGlow);
  // Never frustum-cull the key: it is the one small object the
  // player must spot on a big dark wall.
  keyGroup.traverse(o => { if (o.isMesh) o.frustumCulled = false; });
  keyGroup.position.set(1.5, 1.5, -0.6);
  keyGroup.name = 'stationKey'; keyGroup.userData.clickable = true;
  keyGroup.userData.keyId = 'station'; keyGroup.userData.keyLabel = 'station key';
  mission1.add(keyGroup);
  window._stationKey = keyGroup;
  // Generous invisible click target around the key: the group itself
  // has no geometry, so a click on the key meshes would miss it.
  const keyHit = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.1, 0.9), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  keyHit.position.set(1.5, 1.5, -0.6); keyHit.name = 'stationKey'; keyHit.userData.clickable = true; mission1.add(keyHit);
  window._stationKeyHit = keyHit;
  const keyLabel = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('STATION KEY', '#1a2a44', '#ffd166', ''), transparent: true, depthWrite: false }));
  keyLabel.scale.set(2.0, 0.5, 1); keyLabel.position.set(1.5, 2.15, -0.6); keyLabel.name = 'stationKeyLabel'; mission1.add(keyLabel);
  window._stationKeyLabel = keyLabel;
  // A pulsing gold marker over the hook, like the guards' markers:
  // the key is small against a big wall and was never visually
  // located on the live checks, so the hook gets the same "look
  // here" cue every other objective in the game already has.
  const keyMarker = new THREE.Sprite(new THREE.SpriteMaterial({ map: guardMarkerTex, color: 0xffd166, transparent: true, depthWrite: false }));
  keyMarker.scale.set(0.8, 0.8, 1); keyMarker.position.set(1.5, 2.85, -0.6); keyMarker.name = 'stationKeyMarker'; mission1.add(keyMarker);
  window._stationKeyMarker = keyMarker;
  for (const wx of [-3, 3]) {
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1), new THREE.MeshStandardMaterial({ color: 0x0e1a24, roughness: 0.1, metalness: 0.4 }));
    win.position.set(wx, 2, -0.72); mission1.add(win);
  }
  // Facility sign on the lobby face, shifted east and narrowed: from
  // the parked car in the lot (east of the door) the old centred 5.5 m
  // sign put its R behind the top-left HUD panel. At x 3.8, 3.4 m
  // wide, the whole text clears the panel from the car, from the lot
  // and from the platform spawn.
  const sign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('RONDOUT DAM', '#2a2118', '#ffd166', 'WATER FACILITY'), transparent: true, depthWrite: false }));
  sign.scale.set(3.4, 0.83, 1); sign.position.set(3.8, 4.0, -0.6); mission1.add(sign);
  // The valve room, inside the control station: the player enters through
  // the station door and walks to the valves. The three valve assemblies
  // live on the back wall of the room, not outside on a plinth, so the
  // valve puzzle only opens once he has walked in to reach them.
  buildValveRoom();
  const valveDefs = [
    { key: 'hospital', label: 'HOSPITAL', color: 0x7ac74f, x: -3, labelX: -1.35 },
    { key: 'residential', label: 'RESIDENTIAL', color: 0x4cc9f0, x: 0, labelX: 0 },
    { key: 'industrial', label: 'INDUSTRIAL', color: 0xffd166, x: 3, labelX: 2.55 }
  ];
  window._valveMeshes = {};
  for (const v of valveDefs) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 1.6, 12), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.35 }));
    pipe.rotation.z = Math.PI / 2; pipe.position.set(v.x, 0.55, -5.7); pipe.castShadow = true; mission1.add(pipe);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.06, 10, 24), new THREE.MeshStandardMaterial({ color: v.color, emissive: v.color, emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.3 }));
    wheel.position.set(v.x, 1.25, -5.7); wheel.castShadow = true;
    wheel.name = 'valve' + v.key[0].toUpperCase() + v.key.slice(1); wheel.userData.clickable = true; mission1.add(wheel);
    window._valveMeshes[v.key] = wheel;
    // Generous invisible click target around the whole valve assembly: the
    // torus is a thin ring with an empty hub, so a click dead-centre on the
    // wheel (the obvious place to click) would otherwise miss it entirely.
    const hit = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.6, 1.2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    hit.position.set(v.x, 1.4, -5.7); hit.name = wheel.name; hit.userData.clickable = true; mission1.add(hit);
    window._valveMeshes[v.key + 'Hit'] = hit;
    const spokes = [];
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.8, 0.05), stdMat({ color: v.color, roughness: 0.5 }));
      spoke.position.copy(wheel.position); spoke.rotation.z = s * Math.PI / 3; mission1.add(spoke); spokes.push(spoke);
    }
    // Real 3D pressure gauge above the valve: brass rim, glass face,
    // numbered dial and a needle that follows the live pressure, with a
    // copper pipe and a glass sight tube carrying visible water flow.
    const rec = buildPressureGauge(v);
    rec.wheel = wheel; rec.spokes = spokes;
    pressureGauges[v.key] = rec;
    // Clicking the gauge opens the pressure controls, same as its valve.
    const gaugeHit = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.0, 0.5), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    gaugeHit.position.set(v.x, 2.3, -5.8); gaugeHit.name = wheel.name; gaugeHit.userData.clickable = true; mission1.add(gaugeHit);
    window._valveMeshes[v.key + 'GaugeHit'] = gaugeHit;
    const lbl = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture(v.label, '#111111', '#e8e8e8', ''), transparent: true, depthWrite: false }));
    // The label sits in front of the ceiling pipe drops: the drops
    // (radius 0.22 at z -5.7) have their front surface at z -5.48,
    // which poked through the old label plane at z -5.5 and hid the
    // first letters ("INDUSTRIAL" read "NDUSTRIAL"). At z -5.4 the
    // whole board is in front of every pipe. The HOSPITAL board sits
    // further inboard (labelX -1.35) and all three are narrower
    // (1.05 m) and lower (y 2.62, under the back VALVE ROOM sign at
    // y 2.98), so "HOSPITAL" reads whole from the door, clear of the
    // top-left HUD panel, and from each valve at close range. The
    // dial faces carry the line names too, so the offset board still
    // reads as its line's label.
    lbl.scale.set(1.05, 0.26, 1); lbl.position.set(v.labelX, 2.62, -5.4); mission1.add(lbl);
  }
  // A long main pipe along the back wall, joining the three valves.
  const mainPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 7.5, 12), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.35 }));
  mainPipe.rotation.z = Math.PI / 2; mainPipe.position.set(0, 0.4, -5.85); mainPipe.castShadow = true; mission1.add(mainPipe);
  // Digital control panel, cracked screen, red warning light - sabotaged.
  // It stands on the grass east of the tower entrance (the lobby face is
  // solid, so it cannot stay where the old building's wall was).
  const panel = box(mission1, 1.6, 2, 0.5, 0x2a2f33, 8.2, 1.2, -1, 'digitalPanel', { color: 0x2a2f33, roughness: 0.5, metalness: 0.4 });
  panel.rotation.y = -0.5;
  // The panel is a solid free-standing box east of the lobby: the
  // player walks around it, not through it. It stays clickable from
  // 0.35 m out (the collider stops him at its face, the click target
  // is the panel itself).
  addBoxCollider(mission1Colliders, 7.38, -1.6, 9.02, -0.4);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.9), new THREE.MeshStandardMaterial({ color: 0x1a0505, emissive: 0xff2222, emissiveIntensity: 0.8, roughness: 0.3 }));
  screen.position.set(8.0, 1.5, -0.72); screen.rotation.y = -0.5; mission1.add(screen);
  const warnGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xff2222, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
  warnGlow.scale.set(1.6, 1.6, 1); warnGlow.position.set(8.0, 2.4, -0.7); mission1.add(warnGlow);
  // Sabotage device (hidden until the water is stable): small green board
  // under the staircase inside the valve room, pinned to the east wall
  // beneath the flight, where the player can see it from the room floor
  // by looking under the steps. It used to sit outside on the station
  // wall, so the player had to go back out to find it.
  const dev = box(mission1, 0.05, 0.25, 0.35, 0x7ac74f, 3.9, 0.8, -2.6, 'device1');
  dev.rotation.y = 0; dev.visible = false;
  window._device1 = dev;
  // Generous invisible click target for the small device, same reason as the valves.
  const devHit = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.2, 1.2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  devHit.position.set(3.75, 0.8, -2.6); devHit.name = 'device1'; devHit.userData.clickable = true; devHit.visible = false; mission1.add(devHit);
  window._device1Hit = devHit;
  blobShadow(mission1, -2.8, 6, 0.9, 0.9, 0.55);
  blobShadow(mission1, 2.8, 6, 0.9, 0.9, 0.55);
}
// Valve-balance puzzle (Mission 1).
const pressures = { hospital: 60, residential: 60, industrial: 60 };
let valveTimer = null, stableHold = 0, valveOpen = false;
let valveReopenAt = 0; // walk-up reopen cooldown after Close (see valveClose)
function renderValve() {
  const map = { hospital: 'Hosp', residential: 'Res', industrial: 'Ind' };
  for (const k of Object.keys(pressures)) {
    document.getElementById('press' + map[k]).style.width = pressures[k] + '%';
    document.getElementById('press' + map[k] + 'Val').textContent = pressures[k] + '%';
  }
  // The underground sensor vault reads the same three lines: keep the
  // latest pressures where the vault can read them.
  try { localStorage.setItem('lastSignalPressures', JSON.stringify(pressures)); } catch (e) { /* ignore */ }
  const allOk = Object.values(pressures).every(p => p >= 70);
  document.getElementById('valveStatus').textContent = allOk
    ? 'All lines at 70% or more - holding steady... ' + stableHold + ' / 3s' + (state.trust >= 7 ? ' (Caleb holds the Industrial valve by radio.)' : '')
    : 'Hold all three lines at 70% or above.' + (state.trust >= 7 ? ' Caleb holds the Industrial valve by radio.' : ' Caleb is not sure of the sequence yet - the Industrial valve drifts faster.');
}
function openValveModal() {
  valveOpen = true; stableHold = 0;
  document.getElementById('valveModal').classList.remove('hidden');
  renderValve();
  if (valveTimer) clearInterval(valveTimer);
  valveTimer = setInterval(() => {
    if (!valveOpen) return;
    // The sabotaged digital control overcorrects: one valve drops on its own.
    const keys = ['hospital', 'residential', 'industrial'];
    const k = keys[Math.floor(Math.random() * keys.length)];
    const drop = (k === 'industrial' && state.trust < 7) ? 8 : 6;
    pressures[k] = Math.max(20, pressures[k] - drop);
    if (state.trust >= 7) pressures.industrial = Math.max(pressures.industrial, 70); // Caleb holds it
    try { sfxThud(); } catch (e) { /* ignore */ } // the sabotage clunks as a valve drops
    renderValve();
  }, 5000);
}
document.querySelectorAll('#valveModal button[data-line]').forEach(b => {
  b.onclick = () => {
    const k = b.dataset.line, d = parseInt(b.dataset.d, 10);
    pressures[k] = Math.max(20, Math.min(100, pressures[k] + d));
    try { sfxRepair(); } catch (e) { /* ignore */ }
    renderValve();
  };
});
document.getElementById('valveClose').onclick = () => {
  valveOpen = false;
  // Give the player a moment to walk away from the wheel: without this
  // the walk-up trigger reopens the modal on the very next frame while
  // he is still standing at the valve, so Close appears to do nothing.
  valveReopenAt = Date.now() + 2500;
  if (valveTimer) { clearInterval(valveTimer); valveTimer = null; }
  document.getElementById('valveModal').classList.add('hidden');
};
// Stability is checked once a second while the modal is open.
setInterval(() => {
  if (!actActive) return;
  if (!valveOpen || state.waterStable) return;
  if (Object.values(pressures).every(p => p >= 70)) {
    stableHold++;
    renderValve();
    if (stableHold >= 3) {
      state.waterStable = true; valveOpen = false;
      if (valveTimer) { clearInterval(valveTimer); valveTimer = null; }
      document.getElementById('valveModal').classList.add('hidden');
      integrity('Water', 10);
      setObjectives(OBJ1, 3);
      window._device1.visible = true; window._device1Hit.visible = true;
      toast('Pressure holding - the aqueduct is stable. Something under the staircase catches your eye.');
      moralChoiceWater();
    }
  } else stableHold = 0;
}, 1000);
function moralChoiceWater() {
  showDialogue([
    { who: 'Caleb', text: 'Three lines. Hospital, residential, industrial. We cannot run all three at full pressure - not with the digital control fighting us.' },
    { who: 'Jade', text: 'Hospital is obvious. But the residential line serves a dialysis clinic. And the industrial line feeds the treatment plant - drop it too low and the water is not safe.' },
    { who: 'Jade', text: 'There is no clean answer. We choose - and then we tell the truth about what we did. You pick, Caleb. I trust you.', choices: [
      { label: 'Hospital full - residential reduced 2 hours', effect: () => { integrity('Water', 5); integrity('Comms', 5); state.waterChoice = 'Hospital'; } },
      { label: 'Residential full - protect the dialysis clinic', effect: () => { integrity('Water', 5); trust(1, 'you protected the clinic'); state.waterChoice = 'Residential'; } },
      { label: 'Industrial full - protect the treatment plant', effect: () => { integrity('Power', 5); integrity('Water', -5); state.waterChoice = 'Industrial'; } }
    ] },
    { who: 'Radio', text: 'Copy, Bishop. We will make it work. Hospitals report pressure coming back up.' },
    { who: 'Caleb', text: 'It does not feel good.' },
    { who: 'Jade', text: 'It is not supposed to. Now - that board on the wall. Click it. It is not MTA issue.' }
  ], () => { setObjectives(OBJ1, 4); toast('Click the small green circuit board under the staircase, here in the valve room.'); });
}
// Act II arrival: the player steps off the train at Rondout station.
// No briefing, no dialogue yet: he takes the rental car by the
// platform (0.05 ZAMA) and drives it to the facility first, and the
// mission starts when that drive arrives (see startRentalDrive).
function startArrival() {
  try { registerLipSyncHumans(humans); } catch (e) { /* lip-sync is best effort */ }
  mission1Started = false; arrivalDone = false;
  rentalTaken = false; arrivedByRental = false; travelRental = false;
  // Station door: fresh entry, the single door shut again.
  stationDoorAnim = null; stationDoorOpen = false;
  try { if (stationDoorHinge) stationDoorHinge.rotation.y = 0; } catch (e) { /* ignore */ }
  for (const p of stationLeverPivots) { try { if (p) p.rotation.z = 0; } catch (e) { /* ignore */ } }
  hideTakeRentalButton();
  applyNewYorkClock(true); // Rondout arrival follows the live New York clock.
  currentPlaceKey = 'reservoir';
  setObjectives(['Take the rental car to the water facility: walk to the rental car and click it'], 0);
  updateHUD();
  camera.position.set(ARRIVAL_VIEW.pos[0], ARRIVAL_VIEW.pos[1], ARRIVAL_VIEW.pos[2]);
  // Sync the stored ground position: coming from Act I the stored spot
  // is a train-car position, and beginPlayerFrame would snap him there.
  try { setPlayerPos(ARRIVAL_VIEW.pos[0], ARRIVAL_VIEW.pos[2]); } catch (e) { /* ignore */ }
  state.yaw = ARRIVAL_VIEW.yaw; state.pitch = 0; camBounds = STATION_VIEW;
  // The player's car is already parked in the lot in front of the
  // tower at the facility, 300 m north; he reaches it after the
  // rental drive.
  parkPlayerCar(1);
  // A rental car waits by the platform end (0.05 ZAMA): he drives it to the
  // facility, parks it, and only then does the mission begin.
  buildStationRental();
  // The Map button by the mission board is how the city map opens
  // on demand in Act II (getting in the car never opens it by
  // itself), so it shows from the moment the act starts.
  try { showMapButton(); } catch (e) { /* button is best effort */ }
  toast('Rondout station, 6 AM. You step off the train. A rental car is waiting by the platform - 0.05 ZAMA. Take it to the water facility.');
}
function startMission1() {
  if (mission1Started) return; // the arrival trigger fires exactly once
  mission1Started = true;
  // The drive hides every mission scene while the road shows; Missions 2
  // and 3 put their own scene back when they start, but Mission 1 never
  // did, so after a drive the arrival rendered an empty dark void until
  // something else restored the scene. Show it here, first, so the
  // parking scene is visible from the first frame after the drive ends.
  mission1.visible = true; mission2.visible = false; mission3.visible = false;
  hideTakeRentalButton(); // the rental step is done; the button must not linger
  // Third person on entering the mission, so the player sees himself.
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  // Build the jaw morphs now that the game is on screen, not during the
  // load: mouth estimation must never be able to hold the loading overlay
  // up. The morphs are ready before the first line needs them.
  try { registerLipSyncHumans(humans); } catch (e) { /* lip-sync is best effort */ }
  // A mission always starts outside the valve room: clear the flag so
  // resetView below uses this mission's bounds, not the valve room's.
  inValveRoom = false;
  resetView();
  applyNewYorkClock(true); // Mission 1 follows the live New York clock.
  currentPlaceKey = 'reservoir';
  // The car stays parked in the lot in front of the tower (already
  // parked on arrival; rebuilt here if this start came another way).
  parkPlayerCar(1);
  // Seating happens below, with the briefing as the get-out callback
  // (same pattern as Mission 2).
  // If the player already has the station key (a replay), the key
  // mesh beside the door is hidden so it cannot be picked up twice.
  try {
    const hasIt = hasKey('station');
    if (window._stationKey) window._stationKey.visible = !hasIt;
    if (window._stationKeyHit) window._stationKeyHit.visible = !hasIt;
    if (window._stationKeyLabel) window._stationKeyLabel.visible = !hasIt;
    if (window._stationKeyMarker) window._stationKeyMarker.visible = !hasIt;
  } catch (e) { /* ignore */ }
  setObjectives(OBJ1, 0); updateHUD();
  document.getElementById('timerLabel').textContent = 'Water pressure';
  document.getElementById('timerVal').textContent = 'dropping 2%/hr';
  document.getElementById('timerBar').style.width = '80%';
  // Every mission starts with a briefing: who asked, what is wrong, and
  // what is at stake. The phone call (Act I) covered the first mission;
  // this is the reason for Mission 1. The briefing waits until the
  // player is on foot: on the rental-drive arrival he starts seated
  // in the parked car, and the briefing must never fire while he is
  // still sitting in it (the live check found the Mission 1 briefing
  // modal open over the seated player). It runs as the get-out
  // callback, same as Mission 2; any other entry stands him beside
  // the car and runs it at once.
  const startBriefing = () => {
  showBriefing({
    title: 'Mission 1 - The Water',
    calledBy: 'Jade Morales, MTA signal engineer - she called you at dawn.',
    problem: 'The Delaware Aqueduct pressure is dropping two percent an hour. The valves are inside the water facility, and someone has been tampering with them.',
    stakes: 'Half the city\u2019s water. In 36 hours the taps run dry - hospitals, homes, the treatment plant. And the man behind it used to run the city\u2019s planning office.'
  }, () => {
  showDialogue([
    { who: 'Jade Morales', text: 'Next morning, 6 AM. The Delaware Aqueduct - eighty-five miles, half the city\u2019s water. Pressure is dropping two percent an hour. Thirty-six hours and the taps run dry.' },
    { who: 'Caleb Bishop', text: 'And this Derrick Shaw - he used to work for the city?' },
    { who: 'Jade Morales', text: 'Deputy Director of City Planning, twenty years. He wrote the vulnerability report in 2019. The one they ignored. He was my mentor, once.' },
    { who: 'Caleb Bishop', text: 'So he is not just some lunatic.' },
    { who: 'Jade Morales', text: 'No. He watched the system fail and decided the only way to fix it was to break it. I agree with his diagnosis. Not his prescription.' }
  ], () => {
    setObjectives(OBJ1, 1);
    toast('Enter the valve room through the station door - the valves are inside. Walk up to a valve wheel to open the pressure controls.');
  });
  });
  };
  if (!seatIfDrove(1, startBriefing)) { applyDriveSpawn(1); startBriefing(); }
}

// ---------- The rental car: Rondout station to the water facility ----------
// The player steps off the train, takes a rental car by the platform
// (0.05 ZAMA) and drives it to the facility. The rental is a plain
// light-grey sedan with no brand and no logo; the UI calls it a rental car.
function buildRentalCar() {
  const car = buildCar(0xcfd4d6, { type: 'sedan' });
  car.userData.carName = 'Rental car';
  return car;
}
function buildStationRental() {
  disposeStationRental();
  const g = new THREE.Group();
  // Asphalt pull-off under the car, east of the dirt track by the
  // platform end, so it reads as a parked rental, not a car on the grass.
  const pad = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.06, 5.6), stdMat({ color: 0x3a3d40, roughness: 0.95 }));
  pad.position.set(4.5, 0.03, 9.0); pad.receiveShadow = true; g.add(pad);
  const car = buildRentalCar();
  car.rotation.y = Math.PI; // facing north, up the track toward the facility
  car.position.set(4.5, 0, 9.0);
  g.add(car);
  // Floating board sign so the player can find it from the platform: a
  // solid dark board (not bare text on transparency, which vanished
  // against the sky and trees and never read whole on the live checks).
  // It stands between the track and the car, north of the pad, so it
  // reads whole on the walk north from the platform (over the car at
  // x 4.5 it sat far right of the northward view and was never seen).
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('RENTAL CAR - 0.05 ZAMA', '#1a2a44', '#ffd166', ''), transparent: true, depthWrite: false }));
  // Shifted east and narrowed: at 6 m wide centred on x 1.8 its left
  // letters ("RENTAL") stayed behind the 320px left HUD panel from
  // every platform viewpoint on the live checks.
  label.scale.set(4.8, 1.2, 1); label.position.set(3.2, 3.0, 8.5); g.add(label);
  // Generous invisible hit box over the car, so a tap anywhere on it
  // takes the rental.
  const hit = new THREE.Mesh(new THREE.BoxGeometry(3.0, 2.4, 5.2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  hit.position.set(4.5, 1.1, 9.0); hit.name = 'rentalCar'; hit.userData.clickable = true; g.add(hit);
  stationGroup.add(g);
  stationRental = { group: g, hit, label };
  // The rental is a real car on the platform: it blocks the player on
  // foot, so he walks around it, not through it. The box is in world
  // coordinates (the station sits 300 m south of the facility, so the
  // local (4.5, 9) is world (4.5, 309)), and it is removed with the
  // car, so it never outlives the rental.
  try {
    if (stationRentalBox) { const i = mission1Colliders.indexOf(stationRentalBox); if (i >= 0) mission1Colliders.splice(i, 1); stationRentalBox = null; }
    const r = parkedSedanRect(4.5, 309);
    addBoxCollider(mission1Colliders, r[0], r[1], r[2], r[3]);
    stationRentalBox = mission1Colliders[mission1Colliders.length - 1];
  } catch (e) { /* rental box is best effort */ }
  window._rentalCarHit = hit;
}
function disposeStationRental() {
  if (!stationRental) return;
  try { stationGroup.remove(stationRental.group); } catch (e) { /* ignore */ }
  try { disposeCarGroup(stationRental.group); } catch (e) { /* ignore */ }
  try {
    if (stationRentalBox) { const i = mission1Colliders.indexOf(stationRentalBox); if (i >= 0) mission1Colliders.splice(i, 1); stationRentalBox = null; }
  } catch (e) { /* rental box is best effort */ }
  stationRental = null; window._rentalCarHit = null;
}
// Gold on-screen button, the forgiving path for players who walk up to
// the rental without thinking to click it. Mirrors the Get out button.
function showTakeRentalButton() {
  if (!takeRentalBtnEl) {
    takeRentalBtnEl = document.createElement('div');
    takeRentalBtnEl.id = 'takeRentalBtn';
    takeRentalBtnEl.innerHTML = '<button type="button" id="takeRentalBtnInner" style="padding:14px 26px;font-size:17px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:10px;cursor:pointer;box-shadow:0 2px 12px rgba(0,0,0,0.5);">Take the rental car</button>';
    takeRentalBtnEl.style.cssText = 'position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:56;text-align:center;pointer-events:auto;';
    document.body.appendChild(takeRentalBtnEl);
    document.getElementById('takeRentalBtnInner').onclick = () => { startRentalDrive(); };
  }
  takeRentalBtnEl.style.display = 'block';
}
function hideTakeRentalButton() { if (takeRentalBtnEl) takeRentalBtnEl.style.display = 'none'; }
// Take the rental and drive it to the water facility. Short drive: the
// station and the facility share one map, so the drive is the 12-second
// minimum. On arrival the rental parks in the lot and the mission
// briefing starts only then.
function startRentalDrive() {
  // A rental is paid per take, as many times as he takes it: there is
  // no one-time flag. The take is still blocked while he is already
  // driving, and once Mission 1 has started the rental has done its
  // job (taking it again would re-run the mission start).
  if (travelActive || mission1Started) return;
  if (getBalance() < 0.05) { toast('You need 0.05 ZAMA for the rental car.'); return; }
  if (!stationRental || !stationRental.group) { toast('The rental car would not start - try again.'); return; }
  rentalTaken = true;
  hideTakeRentalButton();
  travelRental = true;
  mapFromKey = 'reservoir';
  // No jump to the road: he is seated in the rental car at the
  // station and drives it out himself, north up the track toward
  // the facility. The station car is only removed once he reaches
  // the gate and the road drive starts (see finishLotExitDrive).
  try {
    // stationRental.group is a wrapper (pad, sign, hit box, and the
    // car inside it at local (4.5, 9), facing north). The car he
    // drives is the sedan inside it, not the wrapper at the origin:
    // seating and driving the wrapper put him at (0, 0) facing south.
    const rentalCar = (stationRental.group.children || []).find(c => c.userData && c.userData.carName === 'Rental car') || stationRental.group;
    const seated = seatPlayerInParkedCar(rentalCar, { x: 3.0, z: 309, yaw: 0 }, null, { quiet: true });
    setObjectives(['Drive the rental car to the water facility: hold GAS (or W) to drive forward, BRAKE (or S) to brake'], 0);
    if (!seated) throw new Error('could not seat the player in the rental car');
    spendMoney(0.05);
    toast('Rental car - 0.05 ZAMA. Balance: ' + moneyFmt(getBalance()) + '.');
    // Station-local bounds: the car drives north out of the station
    // (local z falls toward the facility). The gate sits at the north
    // edge of the station ground.
    // The rental hop is a mission arrival too: when the road drive
    // ends on its own miles, he drives the rental in and parks it in
    // the facility lot himself instead of it parking itself.
    const rentalArrive = () => {
      arrivedByRental = true;
      startMission1();
    };
    rentalArrive.__lsDriveIn = 'mission';
    beginLotExitDrive('reservoir', rentalArrive, { bounds: { x: [-7, 10.5], z: [-5, 13] }, gate: { x: 4.5, z: -5 }, dir: -1, isRental: true });
  } catch (e) {
    // The drive did not start: step out, put the rental back and let
    // him try again.
    travelRental = false; rentalTaken = false;
    try { if (parkedSeatActive) getOutOfParkedCar(); } catch (err) { /* ignore */ }
    try { disposeStationRental(); } catch (err) { /* ignore */ }
    buildStationRental();
    toast('The rental car would not start - try again.');
  }
}

// ---------- Mission 2: The Grid (Con Edison substation) ----------
let keycardMesh, logbookMesh, scadaMesh, manifestoMesh, bombInterval = null, bombTime = 90;
let scadaQteDone = false; // the surge quick-time fires once per SCADA open
// The feeders start OFF target (total 115, feeder A over the 60 cap),
// so the reroute is a real puzzle and the surge quick-time at 20 s
// fires while the player is still working. 33/33/34 stays a valid
// solution, as does any split totalling exactly 100 with none over 60.
const FEEDER_START = { A: 70, B: 25, C: 20 };
const feeders = { A: FEEDER_START.A, B: FEEDER_START.B, C: FEEDER_START.C };
let hasKeycard = false, hasPassphrase = false, guardsDown = false;
// The bluff (walk-up or click) waits for the Mission 2 briefing to
// finish: during the briefing card and the get-out beat the player
// can already be standing near the gate line, and an early trigger
// there stood the line down before he ever saw it patrol.
let mission2BriefingDone = false;
function buildMission2() {
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), stdMat({ color: 0x3a3f42, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; mission2.add(ground);
  // Chain-link fence around the yard: posts + translucent mesh panels.
  // The panels carry a faint emissive so they never render pure black at
  // dusk (at 0.35 opacity with no emissive the whole fence vanished
  // against the dark sky on the live checks), and a steel top rail runs
  // along every side so the yard boundary reads as a line from the lot.
  const fenceMat = new THREE.MeshStandardMaterial({ color: 0x9aa6ae, roughness: 0.4, metalness: 0.7, transparent: true, opacity: 0.6, emissive: 0x141a20, emissiveIntensity: 1 });
  const railMat = stdMat({ color: 0x8a949c, metalness: 0.8, roughness: 0.35 });
  for (const z of [-6, 12]) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(20, 3), fenceMat);
    f.position.set(0, 1.5, z); if (z === 12) f.rotation.y = Math.PI; mission2.add(f);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(20, 0.07, 0.07), railMat);
    rail.position.set(0, 3.0, z); mission2.add(rail);
  }
  for (const x of [-10, 10]) {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(18, 3), fenceMat);
    f.position.set(x, 1.5, 3); f.rotation.y = Math.PI / 2; mission2.add(f);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 18), railMat);
    rail.position.set(x, 3.0, 3); mission2.add(rail);
  }
  for (let x = -10; x <= 10; x += 2.5) for (const z of [-6, 12]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 3, 8), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.4 }));
    p.position.set(x, 1.5, z); mission2.add(p);
  }
  // Two transformers with insulator stacks.
  for (const tx of [-4, 4]) {
    box(mission2, 3, 2.6, 2, 0x5d7050, tx, 1.3, -2, null, { roughness: 0.7, metalness: 0.4 });
    for (let i = 0; i < 3; i++) {
      const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 1.1, 10), stdMat({ color: 0xb8b0a0, roughness: 0.6 }));
      ins.position.set(tx - 0.8 + i * 0.8, 3.1, -2); ins.castShadow = true; mission2.add(ins);
    }
    const hum = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffc978, transparent: true, opacity: 0.15, blending: THREE.AdditiveBlending, depthWrite: false }));
    hum.scale.set(3, 2, 1); hum.position.set(tx, 2, -2); mission2.add(hum);
  }
  // Control room building + SCADA terminal + log book. The walls are a
  // lighter warm grey than the old 0x5a5a55 (which rendered as a black
  // slab at dusk), with lit windows on the yard face and a pale roof
  // slab, so the building reads as a building from the parking lot.
  box(mission2, 7, 3.2, 4.5, 0x82827a, 0, 1.6, -4.5, null, { roughness: 0.95 });
  box(mission2, 7.5, 0.25, 5.0, 0x9c9c94, 0, 3.32, -4.5, null, { roughness: 0.9 });
  const winMat = new THREE.MeshStandardMaterial({ color: 0x2a2010, emissive: 0xffd9a0, emissiveIntensity: 1.1, roughness: 0.3 });
  for (const wx of [-0.6, 0.4, 2.7]) {
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.02, 0.04), stdMat({ color: 0x3a3f44, metalness: 0.6, roughness: 0.4 }));
    frame.position.set(wx, 2.1, -2.23); mission2.add(frame);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.9), winMat);
    win.position.set(wx, 2.1, -2.20); mission2.add(win);
  }
  box(mission2, 1.4, 2.4, 0.15, 0x2a2118, -2, 1.2, -2.2, 'controlDoor');
  // The control-room door is a real door, not a flat slab: a brass
  // lever handle on its face and a lit sign over it, so the player can
  // find it and click it. It stays click-only by design - there is no
  // interior to walk into; the room is a solid SCADA box, the key card
  // opens it from the guards, and the terminal, log book and manifesto
  // are all used from outside.
  const controlHandleMat = new THREE.MeshStandardMaterial({ color: 0xd8b13a, metalness: 0.9, roughness: 0.25 });
  const controlPlate = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 16), controlHandleMat);
  controlPlate.rotation.x = Math.PI / 2;
  controlPlate.position.set(-1.35, 1.15, -2.1); mission2.add(controlPlate);
  const controlLever = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.035, 0.035), controlHandleMat);
  controlLever.position.set(-1.43, 1.15, -2.13); mission2.add(controlLever);
  const controlSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('CONTROL ROOM', '#1a2a44', '#ffd166', ''), transparent: true, depthWrite: false }));
  controlSign.scale.set(2.4, 0.6, 1); controlSign.position.set(-2, 2.75, -2.1); mission2.add(controlSign);
  const desk = box(mission2, 2.2, 0.9, 0.8, 0x3a2f24, 2.5, 0.45, 1.5);
  desk.rotation.y = -0.4;
  scadaMesh = box(mission2, 1.1, 0.75, 0.08, 0x111111, 2.5, 1.35, 1.35, 'scada');
  scadaMesh.rotation.y = -0.4;
  const scadaScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.6), new THREE.MeshStandardMaterial({ color: 0x061a12, emissive: 0x2aff7a, emissiveIntensity: 0.5, roughness: 0.3 }));
  scadaScreen.position.set(2.42, 1.38, 1.28); scadaScreen.rotation.y = -0.4; mission2.add(scadaScreen);
  logbookMesh = box(mission2, 0.4, 0.06, 0.3, 0x8a2a2a, 1.9, 0.95, 1.7, 'logbook');
  logbookMesh.rotation.y = 0.5;
  var logbookHit = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.5, 0.6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  logbookHit.position.set(1.9, 0.95, 1.7); logbookHit.name = 'logbook'; logbookHit.userData.clickable = true; mission2.add(logbookHit);
  window._logbookHit = logbookHit;
  // Manifesto pinned to the control-room wall (revealed after the bomb is dealt with).
  manifestoMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.2), new THREE.MeshStandardMaterial({ color: 0xf2f0e8, roughness: 0.9 }));
  manifestoMesh.position.set(1.5, 1.8, -2.22); manifestoMesh.name = 'manifesto'; manifestoMesh.userData.clickable = true;
  manifestoMesh.visible = false; mission2.add(manifestoMesh);
  var manifestoHit = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.8, 0.5), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  manifestoHit.position.set(1.5, 1.8, -2.1); manifestoHit.name = 'manifesto'; manifestoHit.userData.clickable = true; manifestoHit.visible = false; mission2.add(manifestoHit);
  window._manifestoHit = manifestoHit;
  // Security cameras on poles, with vision cones.
  for (const cx of [-6, 6]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.4, 8), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.4 }));
    pole.position.set(cx, 1.7, 0); mission2.add(pole);
    const cam = box(mission2, 0.35, 0.2, 0.5, 0x1a1d20, cx, 3.4, 0, 'camera');
    cam.rotation.y = cx > 0 ? -0.6 : 0.6;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4, 4, 20, 1, true), new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.06, depthWrite: false, side: THREE.DoubleSide }));
    cone.rotation.x = Math.PI / 2 - 0.5; cone.position.set(cx, 2.6, 2); mission2.add(cone);
  }
  // Key card on the first guard's belt (hidden until the guards stand
  // down). Oversized and unlit bright white with a gold stripe, a glow
  // and a pulsing marker above it: the old card was a real-size
  // 0.16 x 0.1 m lit box flush against the guard's waist (z +0.15 from
  // his centre, inside his torso silhouette and behind his hanging
  // arm from every approach angle), so on the live check no white
  // card could be seen on either guard's belt and the chain blocked
  // at the SCADA terminal. The follow code in the animate loop keeps
  // it on his front hip once he stands down and turns to face the
  // player.
  keycardMesh = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.03), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  keycardMesh.position.set(-3.5, 1.02, 2.24); keycardMesh.name = 'keycard'; keycardMesh.userData.clickable = true;
  keycardMesh.visible = false; mission2.add(keycardMesh);
  const cardStripe = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.005), new THREE.MeshBasicMaterial({ color: 0xd4af37 }));
  cardStripe.position.set(0, 0.05, 0.02); keycardMesh.add(cardStripe);
  const cardGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffffff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  cardGlow.scale.set(0.85, 0.85, 1); cardGlow.name = 'keycardGlow'; keycardMesh.add(cardGlow);
  window._keycardGlow = cardGlow;
  const cardMarker = new THREE.Sprite(new THREE.SpriteMaterial({ map: guardMarkerTex, color: 0xffffff, transparent: true, depthWrite: false }));
  cardMarker.scale.set(0.55, 0.55, 1); cardMarker.position.set(0, 0.62, 0); cardMarker.name = 'keycardMarker'; keycardMesh.add(cardMarker);
  window._keycardMarker = cardMarker;
  // A generous invisible hit box around the guard's belt, so a tap
  // anywhere on his front collects the card.
  var keycardHit = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.2, 1.0), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  keycardHit.position.set(-3.5, 1.05, 2.15); keycardHit.name = 'keycard'; keycardHit.userData.clickable = true; keycardHit.visible = false; mission2.add(keycardHit);
  window._keycardHit = keycardHit;
  blobShadow(mission2, -3.5, 2, 0.9, 0.9, 0.55);
  blobShadow(mission2, 3.5, 2, 0.9, 0.9, 0.55);
  // Parking lot in the yard forecourt, west of the spawn, in front of
  // the control room: the player's car pulls in here off the road.
  buildParkingLot(mission2, PARKING[2].cx, PARKING[2].cz, PARKING[2].carX);
  // A lamp over the lot and a lit sign on the control room, so the yard
  // reads at dusk: the lot, the P sign and the building were lost in the
  // dark on the first live check, and the road beyond the fence was the
  // only thing that read.
  try { const lotLamp = makeStreetLight(Math.PI, 0.08); lotLamp.group.position.set(-8.5, 0, 5.0); mission2.add(lotLamp.group); } catch (e) { /* lamp is decoration */ }
  // Real yard floodlights. The street lamps above only fake their light
  // (emissive head + glow sprite + ground pool) - they never light the
  // yard surfaces, so at dusk the control room, transformers and guards
  // rendered near-black and the yard read as empty dark ground with the
  // lit city street beyond it. These two poles flank the guard line and
  // carry real point lights, plus one at the lot lamp head, so the whole
  // yard - lot, guards, transformers, control room - is lit on arrival.
  const floodPoleMat = stdMat({ color: 0x4a5058, metalness: 0.7, roughness: 0.4 });
  const floodHeadMat = new THREE.MeshStandardMaterial({ color: 0x8a7a5a, emissive: 0xffd9a0, emissiveIntensity: 1.25, roughness: 0.4 });
  for (const fx of [-6.5, 6.5]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.1, 4.6, 10), floodPoleMat);
    pole.position.set(fx, 2.3, 4.5); pole.castShadow = true; mission2.add(pole);
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.35), floodHeadMat);
    head.position.set(fx, 4.65, 4.5); head.rotation.x = 0.5; mission2.add(head);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffe9a8, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(3.2, 3.2, 1); glow.position.set(fx, 4.5, 4.5); mission2.add(glow);
    // Toned down from 180: at full strength the yard read bright and
    // daylike for dusk on the live check. 130 keeps every surface
    // readable (guards, sign, lot, control room) under a dusk sky.
    const fl = new THREE.PointLight(0xffd9a0, 130, 36, 2);
    fl.position.set(fx, 4.4, 4.5); mission2.add(fl);
  }
  const lotLight = new THREE.PointLight(0xffd9a0, 100, 32, 2);
  lotLight.position.set(-8.5, 4.1, 6.1); mission2.add(lotLight);
  // The substation sign is one board with the name and the area on it,
  // so no floating text hangs over it.
  const subSign = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('CON EDISON SUBSTATION', '#1a2a44', '#ffd166', 'LONG ISLAND CITY, QUEENS'), transparent: true, depthWrite: false }));
  subSign.name = 'areaSign'; subSign.userData.areaName = 'LONG ISLAND CITY, QUEENS';
  subSign.scale.set(8, 2, 1); subSign.position.set(0, 3.7, -2.1); mission2.add(subSign);
  // The living city around the yard: the substation sits in Long Island
  // City, so beyond the north fence there is a road with moving cars,
  // houses, an elevated train track with a passing train, and the
  // Manhattan skyline. The fence is translucent, so all of it reads
  // from inside the yard and the scene stops feeling like an empty lot.
  buildCityEnvironment();
  // Wall and furniture colliders (see player.js): the control room is a
  // solid box with no doorway gap - its door is click-only, the key
  // card opens it, and everything inside is used from outside - the
  // transformers are solid, the SCADA desk is solid, and the fence is
  // solid just outside the walk bounds, so it can never shrink the
  // yard. Nothing crosses the guard line at z 2 or the walk from the
  // lot (driveSpawn -1.8, 7) north to the control-room door: the gap
  // between the transformers is 5 m wide, and the door face stays
  // reachable (the player stops 0.35 m short of it, well inside click
  // range for the door, the manifesto and the log book).
  addBoxCollider(mission2Colliders, -3.5, -6.75, 3.5, -2.25);
  addBoxCollider(mission2Colliders, -5.5, -3, -2.5, -1);
  addBoxCollider(mission2Colliders, 2.5, -3, 5.5, -1);
  addBoxCollider(mission2Colliders, 1.33, 0.7, 3.67, 2.3);
  addBoxCollider(mission2Colliders, -10, -6.7, 10, -6.35);
  addBoxCollider(mission2Colliders, -10, 12.35, 10, 12.7);
  addBoxCollider(mission2Colliders, -10.7, -6, -10.35, 12);
  addBoxCollider(mission2Colliders, 10.35, -6, 10.7, 12);
}

// ---------- Living city around the substation (Mission 2) ----------
// Animated: cityCars drive the road, cityTrain runs the elevated track,
// cityPedestrians walk the sidewalks, and the traffic jam honks.
const cityCars = [];
const cityPedestrians = [];
let cityTrain = null;
// A jam car honks its horn: the same two-tone horn as the player's,
// quieter and more distant, twice in a row. The horn is shared
// (sfxHorn), so it respects mute and the game's audio context.
let hornTimer = 0;
function honkHorn() {
  try { sfxHorn(0.35); sfxHorn(0.35, 0.22); } catch (e) { /* horn is decoration */ }
}
// Indicator lamps for a traffic car: small amber lamps at the four
// corners, on the front and rear faces where the player can see them
// (front lamps for oncoming cars, rear lamps for cars ahead). Left is
// the car's own left (local +x); right is local -x. Stored on the
// car's userData so the drive loop can blink the signalled side.
function addCarIndicators(car) {
  try {
    const box = new THREE.Box3().setFromObject(car);
    const hx = (box.max.x - box.min.x) / 2 * 0.75;
    const hz = (box.max.z - box.min.z) / 2 + 0.01;
    const mk = (x, z) => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 0.1, 0.08),
        new THREE.MeshBasicMaterial({ color: 0xffaa00 })
      );
      m.position.set(x, 0.75, z);
      m.visible = false;
      m.name = 'indicator';
      car.add(m);
      return m;
    };
    const fl = mk(hx, hz), fr = mk(-hx, hz), rl = mk(hx, -hz), rr = mk(-hx, -hz);
    car.userData.indicators = { left: [fl, rl], right: [fr, rr] };
  } catch (e) { /* indicators are decoration */ }
}
// Blink a traffic car's signalled side: amber lamps on, 0.35 s on,
// 0.35 s off, while it signals or drifts. The other side stays dark,
// and all lamps go dark when the signal ends.
function updateCarSignal(c, t) {
  try {
    const ind = c.group && c.group.userData && c.group.userData.indicators;
    if (!ind) return;
    const on = !!c.signal && (c.phase === 'signal' || c.phase === 'drift') && (Math.floor(t / 0.35) % 2 === 0);
    const show = on ? c.signal : null;
    for (const m of ind.left) m.visible = show === 'left';
    for (const m of ind.right) m.visible = show === 'right';
  } catch (e) { /* indicators are decoration */ }
}
// White modern facade: a clean white wall with a regular grid of small
// square windows, like the hospital in the photo the user sent (tall white
// tower, rounded corner, rows of windows, lower white wing). The city
// buildings use this so the whole city looks like the photo.
function whiteFacadeTexture(cols, rows, litRatio) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f4f6f8'; ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = '#e2e6ea'; ctx.fillRect(0, 0, 256, 10);
  // A slightly darker ground-floor band, like a real street-level base.
  if (rows > 2) { ctx.fillStyle = '#dfe4e8'; ctx.fillRect(0, 256 - 256 / rows * 0.9, 256, 256 / rows * 0.9); }
  const gw = 256 / cols, gh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    // A thin floor band under each row, so the storeys read apart.
    ctx.fillStyle = 'rgba(120,130,140,0.35)';
    ctx.fillRect(0, (r + 1) * gh - 2, 256, 2);
    for (let col = 0; col < cols; col++) {
      const x = col * gw + gw * 0.2, y = r * gh + gh * 0.22, w = gw * 0.6, h = gh * 0.52;
      // Frame: a pale border with a shadowed lower edge, so each window
      // reads as a framed opening instead of a flat dark square.
      ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      ctx.fillStyle = 'rgba(90,100,110,0.55)'; ctx.fillRect(x - 2, y + h + 1, w + 4, 2);
      // Glass: lit windows glow warm gold, unlit ones are dark glass
      // with a lighter top, like sky reflected in the pane.
      const lit = Math.random() < (litRatio || 0);
      if (lit) {
        const g = ctx.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, '#ffe9a8'); g.addColorStop(1, '#ffb84d');
        ctx.fillStyle = g;
      } else {
        const g = ctx.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, '#4a6a8a'); g.addColorStop(1, '#1c2a3a');
        ctx.fillStyle = g;
      }
      ctx.fillRect(x, y, w, h);
      // Sill: a pale ledge under the glass.
      ctx.fillStyle = '#dfe4e8'; ctx.fillRect(x - 2, y + h + 2, w + 4, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function whiteFacadeMat(cols, rows, litRatio) {
  return new THREE.MeshStandardMaterial({ map: whiteFacadeTexture(cols, rows, litRatio), roughness: 0.85, metalness: 0.02 });
}
// ---------- NYC skyscrapers ----------
// The buildings along the road are skyscrapers now, different varieties
// of the structures that make up New York: slab glass towers, setback
// towers that narrow as they rise, spired and Art Deco crown towers,
// tapered towers, and brick walk-ups with a rooftop water tower. Facades
// are canvas textures with a grid of windows, some lit warm gold, some
// lit cool white, so the towers read at day and at dusk/night.
function skyscraperFacadeTexture(base, cols, rows, litRatio) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
  const gw = 256 / cols, gh = 256 / rows;
  for (let r = 0; r < rows; r++) {
    // A thin floor band under each row, so the storeys read apart.
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillRect(0, (r + 1) * gh - 2, 256, 2);
    for (let col = 0; col < cols; col++) {
      const x = col * gw + gw * 0.2, y = r * gh + gh * 0.22, w = gw * 0.6, h = gh * 0.52;
      // Frame: a pale border with a shadowed lower edge, so each window
      // reads as a framed opening instead of a flat dark square.
      ctx.fillStyle = 'rgba(235,235,225,0.9)'; ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(x - 2, y + h + 1, w + 4, 2);
      if (Math.random() < (litRatio || 0.35)) {
        const g = ctx.createLinearGradient(x, y, x, y + h);
        if (Math.random() < 0.6) { g.addColorStop(0, '#ffe9a8'); g.addColorStop(1, '#ffb84d'); }
        else { g.addColorStop(0, '#e8f2ff'); g.addColorStop(1, '#9ab8d8'); }
        ctx.fillStyle = g;
      } else {
        const g = ctx.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, 'rgba(40,60,80,0.95)'); g.addColorStop(1, 'rgba(8,14,22,0.95)');
        ctx.fillStyle = g;
      }
      ctx.fillRect(x, y, w, h);
      // Sill: a pale ledge under the glass.
      ctx.fillStyle = 'rgba(235,235,225,0.75)'; ctx.fillRect(x - 2, y + h + 2, w + 4, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// A shared palette of facade materials, so towers reuse textures instead
// of making one per building. glow is the starting emissive intensity;
// the drive palette is registered in travelWindowMats so setTimeOfDay
// turns the window glow up at dusk/night and down in daylight.
function skyFacadePalette(glow, register) {
  const defs = [
    { base: '#2e4a66', cols: 6, rows: 16 }, // blue glass
    { base: '#232c33', cols: 8, rows: 20 }, // dark glass
    { base: '#7a4636', cols: 5, rows: 10 }, // brick
    { base: '#cfc4ae', cols: 6, rows: 12 }, // pale stone
    { base: '#b8a888', cols: 5, rows: 14 }, // Art Deco limestone
    { base: '#e8ecef', cols: 6, rows: 12 }  // white modern
  ];
  const mats = defs.map(d => {
    const tex = skyscraperFacadeTexture(d.base, d.cols, d.rows, 0.35);
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: glow, roughness: 0.85 });
    if (register) travelWindowMats.push(m);
    return m;
  });
  return mats;
}
// Shared facade trim materials: one set reused by every roadside
// building, so the real window frames, cornices and bases add meshes
// but no new materials. trimMat is pale painted wood and stone, glassMat
// is dark reflective glass, baseMat is dark street-level stone.
const facadeTrimMat = stdMat({ color: 0xe8e2d4, roughness: 0.85 });
const facadeGlassMat = new THREE.MeshStandardMaterial({ color: 0x2a4a6a, roughness: 0.15, metalness: 0.4 });
const facadeBaseMat = stdMat({ color: 0x4a4a48, roughness: 0.95 });
const facadeCorniceMat = stdMat({ color: 0xd8cfc0, roughness: 0.9 });
// Classic NYC rooftop water tower: a wooden barrel on legs with a cone roof.
function makeWaterTower() {
  const g = new THREE.Group();
  const wood = stdMat({ color: 0x6a4a30, roughness: 0.95 });
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.6, 1.1, 10), wood);
  barrel.position.y = 1.1; barrel.castShadow = true; g.add(barrel);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.65, 0.5, 10), stdMat({ color: 0x4a3220, roughness: 0.95 }));
  cone.position.y = 1.9; g.add(cone);
  for (const [lx, lz] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 6), stdMat({ color: 0x3a3a3a, roughness: 0.8 }));
    leg.position.set(lx, 0.35, lz); g.add(leg);
  }
  return g;
}
// One varied NYC tower, standing on the ground (y = 0 at the base).
// style: 'slab' | 'setback' | 'spired' | 'tapered' | 'brick' | 'deco'.
// facadeMat is one material from skyFacadePalette.
function makeSkyscraper(style, w, h, d, facadeMat) {
  const g = new THREE.Group();
  const roofMat = stdMat({ color: 0x3a3f44, roughness: 0.9 });
  const goldMat = stdMat({ color: 0xc8b060, metalness: 0.5, roughness: 0.4 });
  const box = (bw, bh, bd, y, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [mat, mat, roofMat, roofMat, mat, mat]);
    m.position.y = y; m.castShadow = true; g.add(m); return m;
  };
  if (style === 'setback') {
    box(w, h * 0.55, d, h * 0.275, facadeMat);
    box(w * 0.7, h * 0.3, d * 0.7, h * 0.55 + h * 0.15, facadeMat);
    box(w * 0.45, h * 0.15, d * 0.45, h * 0.85 + h * 0.075, facadeMat);
  } else if (style === 'tapered') {
    const r = (w / 2) * Math.SQRT2;
    const t = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r, h, 4, 1), facadeMat);
    t.rotation.y = Math.PI / 4; t.position.y = h / 2; t.castShadow = true; g.add(t);
    box(w * 0.3, h * 0.08, d * 0.3, h + h * 0.04, roofMat);
  } else if (style === 'spired') {
    box(w, h, d, h / 2, facadeMat);
    box(w * 0.6, h * 0.08, d * 0.6, h + h * 0.04, roofMat);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.35, h * 0.22, 8), stdMat({ color: 0x8a7a3a, metalness: 0.7, roughness: 0.35 }));
    spire.position.y = h + h * 0.08 + h * 0.11; g.add(spire);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
    tip.position.y = h + h * 0.08 + h * 0.22; g.add(tip);
  } else if (style === 'deco') {
    box(w, h, d, h / 2, facadeMat);
    box(w * 0.7, h * 0.06, d * 0.7, h + h * 0.03, goldMat);
    box(w * 0.45, h * 0.06, d * 0.45, h + h * 0.09, goldMat);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.2, h * 0.12, 8), stdMat({ color: 0x8a7a3a, metalness: 0.7, roughness: 0.35 }));
    spire.position.y = h + h * 0.12 + h * 0.06; g.add(spire);
  } else if (style === 'brick') {
    box(w, h, d, h / 2, facadeMat);
    if (Math.random() < 0.6) { const wt = makeWaterTower(); wt.position.set(0, h, 0); g.add(wt); }
    else box(w * 0.4, 1.0, d * 0.4, h + 0.5, roofMat); // rooftop penthouse
  } else { // slab
    box(w, h, d, h / 2, facadeMat);
    box(w * 0.5, 1.2, d * 0.5, h + 0.6, roofMat);
  }
  // A real street-level base and, on the flat-topped styles, a proud
  // cornice, so the tower meets the ground and the sky with depth
  // instead of a flat box ending in mid-air.
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 1.2, d + 0.3), facadeBaseMat);
  plinth.position.y = 0.6; plinth.castShadow = true; plinth.userData.facadePart = 'base'; g.add(plinth);
  if (style === 'slab' || style === 'brick') {
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.35, d + 0.3), facadeCorniceMat);
    cornice.position.y = h + 0.17; cornice.castShadow = true; cornice.userData.facadePart = 'cornice'; g.add(cornice);
  }
  return g;
}
// Pick a tower style and a height band for it, so the skyline mixes very
// tall, tall, medium and shorter towers instead of one height. minH
// excludes styles too short for the spot (the skyline wants tall only).
function pickSkyscraper(palette, minH) {
  const bands = { slab: [24, 50], setback: [20, 45], spired: [28, 55], tapered: [22, 42], brick: [8, 16], deco: [26, 48] };
  const floor = minH || 0;
  const styles = Object.keys(bands).filter(s => bands[s][1] >= floor);
  const style = styles[Math.floor(Math.random() * styles.length)];
  const band = bands[style];
  const lo = Math.max(band[0], floor);
  const h = lo + Math.random() * (band[1] - lo);
  const w = 7 + Math.random() * 5, d = 7 + Math.random() * 3;
  const mat = palette[Math.floor(Math.random() * palette.length)];
  return { group: makeSkyscraper(style, w, h, d, mat), h, w, d, style };
}
// ---------- Tiled road (from the street photo the user sent) ----------
// The city streets are a GREEN TILED road: hexagonal tiles, green bike
// lanes with bicycle symbols, "MAIN ST" painted on the road, parked cars
// on both sides, trees lining the street, shops with awnings, and a white
// striped crosswalk. The hex tile pattern is drawn on a canvas and
// repeated along the road.
function hexTileTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2a5a35'; ctx.fillRect(0, 0, 256, 256); // grout between tiles
  const s = 18; // hexagon size (centre to vertex)
  const hw = Math.sqrt(3) * s, hh = 1.5 * s;
  let row = 0;
  for (let y = -hh; y < 256 + hh; y += hh, row++) {
    for (let x = -hw; x < 256 + hw; x += hw) {
      const cx = x + (row % 2 === 0 ? 0 : hw / 2);
      const cy = y;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = Math.PI / 6 + k * Math.PI / 3; // pointy-top hexagon
        const px = cx + Math.cos(a) * (s - 1.5), py = cy + Math.sin(a) * (s - 1.5);
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = (row + Math.round(cx / hw)) % 2 === 0 ? '#3d7a4d' : '#4a8a5a';
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping;
  return tex;
}
// A white bicycle symbol (two wheels and a frame) for the bike lanes.
function bikeSymbolTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.arc(30, 88, 20, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(98, 88, 20, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(30, 88); ctx.lineTo(58, 52); ctx.lineTo(98, 88); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(58, 52); ctx.lineTo(78, 52); ctx.lineTo(98, 88); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(58, 52); ctx.lineTo(48, 88); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(72, 40); ctx.lineTo(86, 40); ctx.stroke();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// "MAIN ST" painted on the road in white.
function mainStTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 512, 128);
  ctx.fillStyle = '#f2f2f2'; ctx.font = 'bold 64px Arial'; ctx.textAlign = 'center';
  ctx.fillText('MAIN ST', 256, 84);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// A simple parked car (body + cabin + wheels), for the street sides and
// the car park. Returns a group; the caller positions and rotates it.
// A realistic street car, built from parts (see player.js buildCar):
// a shaped body with a hood, a glass cabin with a roof, four wheels
// with hubs, headlights, taillights, a grille and bumpers - not a box.
function makeStreetCar(color) {
  const hex = (color === undefined || color === null) ? 0x9aa5ad : color;
  return buildCar(hex, { type: 'sedan' });
}
// A street tree: a trunk and a round canopy.
function makeStreetTree() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 1.4, 8), stdMat({ color: 0x5a3a22, roughness: 0.95 }));
  trunk.position.y = 0.7; g.add(trunk);
  const top = new THREE.Mesh(new THREE.SphereGeometry(0.85, 12, 10), stdMat({ color: 0x2e6a2e, roughness: 0.95 }));
  top.position.y = 1.9; top.scale.y = 0.85; g.add(top);
  return g;
}
// Street furniture, shared by the three roads: a bench, a litter bin
// and a fire hydrant. Each group is named, so the harness can count
// them back. All sit on the sidewalk, clear of the driving lanes and
// the pedestrian lanes. The bench is 1.8 m long along its local z, so
// on a street that runs along x, rotate it by PI/2.
function makeStreetBench() {
  const g = new THREE.Group(); g.name = 'streetBench';
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.45, 1.8), stdMat({ color: 0x6b4226, roughness: 0.85 }));
  seat.position.y = 0.45; seat.castShadow = true; g.add(seat);
  for (const dz of [-0.7, 0.7]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.12), stdMat({ color: 0x3a3a3a, roughness: 0.9 }));
    leg.position.set(0, 0.11, dz); g.add(leg);
  }
  return g;
}
function makeStreetBin() {
  const g = new THREE.Group(); g.name = 'streetBin';
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.75, 10), stdMat({ color: 0x2e5a3a, roughness: 0.9 }));
  body.position.y = 0.38; body.castShadow = true; g.add(body);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.06, 10), stdMat({ color: 0x1e3a26, roughness: 0.9 }));
  rim.position.y = 0.78; g.add(rim);
  return g;
}
function makeStreetHydrant() {
  const g = new THREE.Group(); g.name = 'streetHydrant';
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.6, 10), stdMat({ color: 0xc0392b, roughness: 0.7 }));
  body.position.y = 0.3; body.castShadow = true; g.add(body);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), stdMat({ color: 0xc0392b, roughness: 0.7 }));
  cap.position.y = 0.62; g.add(cap);
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.16, 8), stdMat({ color: 0xc0392b, roughness: 0.7 }));
  nozzle.rotation.z = Math.PI / 2; nozzle.position.set(0.18, 0.45, 0); g.add(nozzle);
  return g;
}
// A shop awning: a sloped striped panel over a shopfront, with a sign.
function makeShopAwning(color, label) {
  const g = new THREE.Group();
  const awn = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.12, 1.6), stdMat({ color, roughness: 0.8 }));
  awn.position.set(0, 2.6, 0.8); awn.rotation.x = 0.35; g.add(awn);
  if (label) {
    // The shop name as a real board on the awning's front edge, like a
    // valance sign, not floating text above it.
    const b = makeWallBoard(label, '', 3.4, 0.6);
    b.position.set(0, 2.33, 1.58); g.add(b);
  }
  return g;
}
// A real shopfront for the ground floor of a low tower: a pale trim
// frame proud of the wall, dark glass recessed behind it, a mullion down
// the middle, a sill under the glass, and a door beside it. Built facing
// local +z (toward the road); rotate the group like the awnings
// (side > 0 ? -PI/2 : PI/2) so +z points at the road.
function makeRoadShopfront(width) {
  const g = new THREE.Group();
  const w = width || 4.4;
  const trim = new THREE.Mesh(new THREE.BoxGeometry(w, 2.5, 0.16), facadeTrimMat);
  trim.position.set(0, 1.35, 0); trim.castShadow = true; trim.userData.facadePart = 'shopfrontTrim'; g.add(trim);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w - 1.6, 2.0), facadeGlassMat);
  glass.position.set(-0.55, 1.35, 0.06); glass.userData.facadePart = 'shopfrontGlass'; g.add(glass);
  const mull = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.0, 0.04), facadeTrimMat);
  mull.position.set(-0.55, 1.35, 0.08); mull.userData.facadePart = 'shopfrontTrim'; g.add(mull);
  const door = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.2, 0.08), stdMat({ color: 0x2a2118, roughness: 0.7 }));
  door.position.set(w / 2 - 0.75, 1.15, 0.07); door.userData.facadePart = 'shopfrontDoor'; g.add(door);
  const sill = new THREE.Mesh(new THREE.BoxGeometry(w - 1.6, 0.12, 0.14), facadeTrimMat);
  sill.position.set(-0.55, 0.3, 0.06); sill.userData.facadePart = 'shopfrontTrim'; g.add(sill);
  return g;
}
function buildCityEnvironment() {
  cityPedObstacles = [];
  // Road running east-west just beyond the north fence (z = -15). The
  // street looks like the photo: a GREEN TILED road (hexagonal tiles),
  // green bike lanes with bicycle symbols, "MAIN ST" painted on it,
  // parked cars on both sides, trees lining the street, shops with
  // awnings, and a white striped crosswalk. The road is a wide
  // multi-lane road, 17 m across (z -23.5 to -6.5): two car lanes each
  // way, a yellow centre line, white lane dashes, a green bike lane
  // each side and parked cars at the curbs. Layout from the curb in:
  // parked cars, bike lane, two car lanes, bike lane, parked cars.
  const roadTex = hexTileTexture();
  roadTex.repeat.set(20, 4.86);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(90, 17), new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.95 }));
  road.rotation.x = -Math.PI / 2; road.position.set(0, 0.03, -15); road.receiveShadow = true; mission2.add(road);
  // Green bike lanes along both edges of the road.
  for (const z of [-8.25, -21.75]) {
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(90, 1.0), stdMat({ color: 0x2e7a4a, roughness: 0.95 }));
    lane.rotation.x = -Math.PI / 2; lane.position.set(0, 0.05, z); mission2.add(lane);
  }
  // Bicycle symbols painted in the bike lanes.
  const bikeTex = bikeSymbolTexture();
  for (const z of [-8.25, -21.75]) for (const x of [-30, -10, 10, 30]) {
    const sym = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: bikeTex, transparent: true, opacity: 0.85, depthWrite: false }));
    sym.rotation.x = -Math.PI / 2; sym.position.set(x, 0.06, z); mission2.add(sym);
  }
  // "MAIN ST" painted on the road.
  const mainTex = mainStTexture();
  for (const x of [-20, 20]) {
    const t = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshBasicMaterial({ map: mainTex, transparent: true, opacity: 0.9, depthWrite: false }));
    t.rotation.x = -Math.PI / 2; t.position.set(x, 0.06, -15); mission2.add(t);
  }
  // A white striped crosswalk across the road (zebra stripes).
  for (let i = 0; i < 6; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 16.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(8 + i * 1.15, 0.06, -15); mission2.add(stripe);
  }
  // Dashed yellow centre line.
  for (let x = -42; x <= 42; x += 4) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.18), new THREE.MeshBasicMaterial({ color: 0xd8b13a }));
    dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.05, -15); mission2.add(dash);
  }
  // White dashed lane dividers between the two lanes each way.
  for (let x = -40; x <= 42; x += 4) {
    for (const z of [-12, -18]) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.18), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
      dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.05, z); mission2.add(dash);
    }
  }
  // Parked cars parallel to the curb, facing with their side's traffic
  // (near row faces east, far row faces west), at z -7.5 and -22.5:
  // clear of both driving lanes (east lanes end at z -9, west at
  // z -21) and clear of the sidewalks, so no parked car sits in
  // the road and the flowing traffic never drives through one.
  const parkCols = [0xc0392b, 0x2e6fb0, 0xd8d8d8, 0x3a3a3a, 0xc07a1a, 0x5a7a3a, 0x7a2e5a];
  for (const [px, pz, faceEast] of [[-35, -7.5, true], [-25, -7.5, true], [15, -7.5, false], [30, -7.5, true], [-30, -22.5, false], [-10, -22.5, true], [20, -22.5, false], [35, -22.5, true]]) {
    const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
    pc.position.set(px, 0, pz);
    pc.rotation.y = faceEast ? Math.PI / 2 : -Math.PI / 2;
    mission2.add(pc);
    // Solid: the quarter turn puts the sedan's length along x and its
    // width along z, shrunk 0.1 a side like the trek cars.
    addBoxCollider(mission2Colliders, px - 2.1, pz - 0.825, px + 2.1, pz + 0.825);
  }
  // Trees lining the far sidewalk.
  for (const tx of [-38, -26, -14, -2, 10, 22, 34, 42]) {
    const tree = makeStreetTree();
    tree.position.set(tx, 0, -25.5); mission2.add(tree);
    cityPedObstacles.push({ minX: tx - 0.55, maxX: tx + 0.55, minZ: -25.5 - 0.55, maxZ: -25.5 + 0.55 });
  }
  // Street lights along the road: real cobra-head lamps on the
  // sidewalks, alternating sides, so the road is lit at dusk like a real
  // street. Mission 2 is dusk, so the lamps are on here.
  for (const [lx, lz, lry] of [[-36, -6.0, Math.PI], [-18, -25.7, 0], [0, -6.0, Math.PI], [18, -25.7, 0], [36, -6.0, Math.PI]]) {
    const lamp = makeStreetLight(lry, 0.08);
    lamp.group.position.set(lx, 0, lz); mission2.add(lamp.group);
    cityPedObstacles.push({ minX: lx - 0.45, maxX: lx + 0.45, minZ: lz - 0.45, maxZ: lz + 0.45 });
  }
  // Parked cars along the curb, so the street reads as busy without
  // blocking the driving lanes. The old bumper-to-bumper jam sat in the
  // east lane and the flowing cars drove straight through it, so the
  // road looked packed. Now the lanes flow and the parked row is off
  // to the side, clear of traffic.
  for (let i = 0; i < 5; i++) {
    const px = -30 + i * 9;
    const pc = makeStreetCar(parkCols[i % parkCols.length]);
    pc.position.set(px, 0, -7.5);
    // Parallel-parked like the fuller row below: the old perpendicular
    // cars stood across the near sidewalk, so the near-crowd lane ran
    // straight through them. Parallel, the lane clears them.
    pc.rotation.y = i % 2 === 0 ? Math.PI / 2 : -Math.PI / 2;
    mission2.add(pc);
    // Solid: the quarter turn puts the sedan's length along x and its
    // width along z, shrunk 0.1 a side like the trek cars.
    addBoxCollider(mission2Colliders, px - 2.1, -7.5 - 0.825, px + 2.1, -7.5 + 0.825);
    cityPedObstacles.push({ minX: px - 2.4, maxX: px + 2.4, minZ: -7.5 - 1.125, maxZ: -7.5 + 1.125 });
  }
  // Lively again after the widening: the same dressing was pushed 10 m
  // further from the road, so the street read as empty. Fill the wider
  // street back in: more trees and lamps on the far sidewalk, a fuller
  // parked line on both curbs, benches, bins, hydrants, a newsstand, a
  // food cart and a bus stop by the shops, and a second crosswalk. The
  // lanes, the bike lanes and the crowd are untouched.
  // More trees on the far sidewalk, between the first row's trees.
  for (const tx of [-32, -20, -8, 4, 16, 28]) {
    const tree = makeStreetTree();
    tree.position.set(tx, 0, -25.5); mission2.add(tree);
    cityPedObstacles.push({ minX: tx - 0.55, maxX: tx + 0.55, minZ: -25.5 - 0.55, maxZ: -25.5 + 0.55 });
  }
  // More lamps: six more on the far side, two more on the near side,
  // all clear of the trees above.
  for (const [lx, lz, lry] of [[-40, -25.7, 0], [-28, -25.7, 0], [-4, -25.7, 0], [8, -25.7, 0], [32, -25.7, 0], [40, -25.7, 0], [-18, -6.0, Math.PI], [18, -6.0, Math.PI]]) {
    const lamp = makeStreetLight(lry, 0.08);
    lamp.group.position.set(lx, 0, lz); mission2.add(lamp.group);
    cityPedObstacles.push({ minX: lx - 0.45, maxX: lx + 0.45, minZ: lz - 0.45, maxZ: lz + 0.45 });
  }
  // A fuller parked line on both curbs, parallel like the first row.
  for (const [px, pz, faceEast] of [[-41, -7.5, true], [-16, -7.5, false], [10, -7.5, true], [25, -7.5, false], [40, -7.5, true], [-40, -22.5, false], [-20, -22.5, true], [0, -22.5, false], [10, -22.5, true], [30, -22.5, false]]) {
    const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
    pc.position.set(px, 0, pz);
    pc.rotation.y = faceEast ? Math.PI / 2 : -Math.PI / 2;
    mission2.add(pc);
    addBoxCollider(mission2Colliders, px - 2.1, pz - 0.825, px + 2.1, pz + 0.825);
    cityPedObstacles.push({ minX: px - 2.4, maxX: px + 2.4, minZ: pz - 1.125, maxZ: pz + 1.125 });
  }
  // Benches and bins on the far sidewalk, in front of the shops. The
  // bench is long along x here, so it is turned by PI/2.
  for (const bx of [-34, -12, 12, 26]) {
    const bench = makeStreetBench();
    bench.rotation.y = Math.PI / 2;
    bench.position.set(bx, 0, -26.2); mission2.add(bench);
    cityPedObstacles.push({ minX: bx - 1.2, maxX: bx + 1.2, minZ: -26.2 - 0.6, maxZ: -26.2 + 0.6 });
  }
  for (const bx of [-22, 0, 18]) {
    const bin = makeStreetBin();
    bin.position.set(bx, 0, -26.2); mission2.add(bin);
    cityPedObstacles.push({ minX: bx - 0.65, maxX: bx + 0.65, minZ: -26.2 - 0.65, maxZ: -26.2 + 0.65 });
  }
  // A newsstand at the west end of the shop row and a food cart at the
  // east end, plus a bus stop sign by the shops.
  const newsstand = new THREE.Group(); newsstand.name = 'newsstand';
  const nsBody = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.4, 1.5), stdMat({ color: 0x2e6a7a, roughness: 0.85 }));
  nsBody.position.y = 1.2; nsBody.castShadow = true; newsstand.add(nsBody);
  const nsRoof = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.12, 1.8), stdMat({ color: 0xc0392b, roughness: 0.8 }));
  nsRoof.position.y = 2.5; newsstand.add(nsRoof);
  const nsBoard = makeWallBoard('NEWS', '', 1.6, 0.5); nsBoard.position.set(0, 1.9, 0.78); newsstand.add(nsBoard);
  newsstand.position.set(-44, 0, -26); mission2.add(newsstand);
  cityPedObstacles.push({ minX: -44 - 1.3, maxX: -44 + 1.3, minZ: -26 - 1.05, maxZ: -26 + 1.05 });
  const foodCart = new THREE.Group(); foodCart.name = 'foodCart';
  const fcBody = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.1, 1.8), stdMat({ color: 0xd8b13a, roughness: 0.8 }));
  fcBody.position.y = 0.85; fcBody.castShadow = true; foodCart.add(fcBody);
  const fcCanopy = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 2.0), stdMat({ color: 0xc0392b, roughness: 0.8 }));
  fcCanopy.position.y = 2.0; fcCanopy.rotation.x = 0.12; foodCart.add(fcCanopy);
  for (const wz of [-0.7, 0.7]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 12), stdMat({ color: 0x2a2a2a, roughness: 0.9 }));
    wheel.rotation.z = Math.PI / 2; wheel.position.set(0.5, 0.28, wz); foodCart.add(wheel);
  }
  foodCart.position.set(44, 0, -26); mission2.add(foodCart);
  cityPedObstacles.push({ minX: 44 - 1.3, maxX: 44 + 1.3, minZ: -26 - 1.2, maxZ: -26 + 1.2 });
  const busPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 8), stdMat({ color: 0x3a4046, metalness: 0.6, roughness: 0.5 }));
  busPole.position.set(-6, 1.2, -25.8); mission2.add(busPole);
  cityPedObstacles.push({ minX: -6 - 0.45, maxX: -6 + 0.45, minZ: -25.8 - 0.45, maxZ: -25.8 + 0.45 });
  const busBoard = makeWallBoard('BUS STOP', '', 1.6, 0.5); busBoard.name = 'busStop';
  busBoard.position.set(-6, 2.2, -25.8); mission2.add(busBoard);
  // Hydrants along the far curb, between the parked cars.
  for (const hx of [-36, -5, 25, 44]) {
    const hyd = makeStreetHydrant();
    hyd.position.set(hx, 0, -23.3); mission2.add(hyd);
  }
  // A second crosswalk, west of the first.
  for (let i = 0; i < 6; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 16.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(-20 + i * 1.15, 0.06, -15); mission2.add(stripe);
  }
  // Cars: four lanes, two each way, with DIFFERENT types of cars on the
  // road - sedan, SUV, taxi, pickup truck, bus, hatchback and van - so
  // the highway reads as real traffic, not one car copied six times.
  // Each lane moves at one speed, so cars in a lane keep their spacing
  // and never bunch up into a pack.
  const trafficMix = [
    { type: 'sedan', col: 0xc0392b }, { type: 'suv', col: 0x2e6fb0 },
    { type: 'taxi', col: 0xf2c200 }, { type: 'truck', col: 0x5a5a5a },
    { type: 'bus', col: 0x2e7a4a }, { type: 'hatchback', col: 0xd8d8d8 },
    { type: 'sedan', col: 0xc07a1a }, { type: 'suv', col: 0x3a3a3a },
    { type: 'taxi', col: 0xf2c200 }, { type: 'hatchback', col: 0x8a2a22 },
    { type: 'van', col: 0x9aa5ad }, { type: 'sedan', col: 0x2a4a6a },
    { type: 'suv', col: 0xd8d8d8 },
  ];
  const laneSpeed = { east: 7, west: -6.5 };
  for (let i = 0; i < trafficMix.length; i++) {
    const east = i % 2 === 0; // even cars go east (+x) on the near lane
    const spec = trafficMix[i];
    const car = buildCar(spec.col, { type: spec.type });
    car.position.set(-44 + i * 6.8, 0, east ? (i % 4 === 0 ? -10.5 : -13.5) : (i % 4 === 1 ? -16.5 : -19.5)); // car lanes: two each way, inside the bike lanes
    if (!east) car.rotation.y = Math.PI; // face the direction of travel
    mission2.add(car);
    cityCars.push({ group: car, speed: east ? laneSpeed.east : laneSpeed.west, honkAt: 0 });
  }
  // The grey van: a plain grey van with blue windows, driving the east
  // lane with the other traffic. No logo, no text, no rope, no person
  // behind it - it is just a van on the road.
  const greyVan = buildCar(0x9aa5ad, { type: 'van' });
  greyVan.position.set(-20, 0, -13.5);
  mission2.add(greyVan);
  cityCars.push({ group: greyVan, speed: laneSpeed.east, honkAt: 0 });
  // Pedestrians on the sidewalks: a busy crowd, like the reference
  // video - singles and pairs, different paces, some on a phone, some
  // with bags, plus small groups standing and chatting by the shops.
  // They walk along the street (lane axis x) and wrap at the ends, so
  // the crowd keeps entering and leaving.
  const nearCrowd = makeCrowd({ count: 12, lane: { axis: 'x', fixed: -6.3, min: -44, max: 44, outward: -1 } });
  const farCrowd = makeCrowd({ count: 20, lane: { axis: 'x', fixed: -25, min: -44, max: 44, outward: -1 } });
  for (const p of [...nearCrowd, ...farCrowd]) { mission2.add(p.group); cityPedestrians.push(p); }
  // Standing groups chatting by the shop fronts on the far sidewalk.
  // Heading 0 lines the followers up along the sidewalk.
  for (const gx of [-30, -5, 20]) {
    const grp = makePedestrianGroup(2 + (Math.random() < 0.5 ? 1 : 0), { speed: 0, idle: true, heading: 0, lane: { axis: 'x', fixed: -25, min: -44, max: 44 }, x: gx, z: -25 });
    for (const p of grp) { mission2.add(p.group); cityPedestrians.push(p); }
  }
  createChatterBubbles(mission2, cityChatterBubbles);
  // Houses beyond the road (z = -29), a small residential row - clean
  // white modern boxes with rows of windows, like the photo, flat roofs.
  const shopNames = ['CAFE', 'DELI', 'BAKERY', 'PHARMACY', 'FLOWERS', 'BOOKS', 'PIZZA'];
  const awnCols = [0xc0392b, 0x2e6fb0, 0x2e7a4a, 0xc07a1a, 0x7a2e5a, 0x3a3a3a, 0xd8b13a];
  // Houses beyond the road (z = -29), a small shop row: varied heights
  // and fronts, white, brick and pale stone, some with a rooftop water
  // tower, so the row reads as a real New York street, not one box.
  const shopPalette = skyFacadePalette(0.55, false);
  for (let i = 0; i < 7; i++) {
    const hx = -30 + i * 10 + (Math.random() * 3 - 1.5);
    const h = new THREE.Group();
    const sh = 2.6 + Math.random() * 1.9; // 2.6 to 4.5 high
    const shopMat = shopPalette[Math.floor(Math.random() * shopPalette.length)];
    const base = new THREE.Mesh(new THREE.BoxGeometry(5, sh, 4.5), shopMat);
    base.position.y = sh / 2; base.castShadow = true; h.add(base);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.15, 4.7), stdMat({ color: 0xe8ecef, roughness: 0.9 }));
    roof.position.y = sh + 0.05; roof.castShadow = true; h.add(roof);
    if (Math.random() < 0.3) { const wt = makeWaterTower(); wt.scale.setScalar(0.7); wt.position.set(1.2, sh + 0.1, 0); h.add(wt); }
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshStandardMaterial({ color: 0x201808, emissive: 0xffc978, emissiveIntensity: 0.9 }));
    win.position.set(-1, 1.4, 2.28); h.add(win);
    const win2 = win.clone(); win2.position.set(1.2, 1.4, 2.28); h.add(win2);
    // A shop awning over the shopfront, with the shop name.
    const awn = makeShopAwning(awnCols[i % awnCols.length], shopNames[i % shopNames.length]);
    awn.position.set(0, 0, 2.3); h.add(awn);
    h.position.set(hx, 0, -29); mission2.add(h);
  }
  // Elevated train track (the 7 line) running east-west at z = -34,
  // deck at y = 4.5 on pillars, with two rails the player can see.
  const deck = new THREE.Mesh(new THREE.BoxGeometry(90, 0.5, 3), stdMat({ color: 0x3a3f44, roughness: 0.9 }));
  deck.position.set(0, 4.5, -34); deck.castShadow = true; mission2.add(deck);
  for (const rz of [-34.7, -33.3]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(90, 0.12, 0.12), stdMat({ color: 0x9aa2a8, metalness: 0.9, roughness: 0.3 }));
    rail.position.set(0, 4.85, rz); mission2.add(rail);
  }
  for (let x = -42; x <= 42; x += 7) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 4.3, 0.8), stdMat({ color: 0x4a4f54, roughness: 0.9 }));
    pillar.position.set(x, 2.15, -34); pillar.castShadow = true; mission2.add(pillar);
  }
  // The train: three cars with lit windows, running the elevated track.
  cityTrain = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const car = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(6.5, 2.2, 2.2), stdMat({ color: 0x2a4a6a, roughness: 0.5, metalness: 0.4 }));
    body.position.y = 1.4; body.castShadow = true; car.add(body);
    for (let w = 0; w < 4; w++) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.7), new THREE.MeshStandardMaterial({ color: 0x201808, emissive: 0xffd166, emissiveIntensity: 1.0 }));
      win.position.set(-2.4 + w * 1.6, 1.5, 1.12); car.add(win);
      const winB = win.clone(); winB.position.z = -1.12; winB.rotation.y = Math.PI; car.add(winB);
    }
    car.position.set(i * 7, 4.8, -34);
    cityTrain.add(car);
  }
  cityTrain.position.set(-30, 0, 0);
  mission2.add(cityTrain);
  // Manhattan skyline in the far background (z = -40 to -52): varied NYC
  // skyscrapers, slab glass, setback, spired, tapered, brick and Art Deco
  // crowns, hazed by the fog so the city reads at a distance. Windows
  // glow at dusk. Only tall towers here (18 and up).
  const skyPalette = skyFacadePalette(0.55, false);
  for (let i = 0; i < 10; i++) {
    const pick = pickSkyscraper(skyPalette, 18);
    pick.group.position.set(-42 + i * 9.5 + (Math.random() * 3 - 1.5), 0, -40 - Math.random() * 12);
    mission2.add(pick.group);
  }
  // Object collision for the city crowd: the lamps, trees, parked cars,
  // benches, bins, newsstand, food cart and bus stop pole the lanes
  // pass. Handed to every city pedestrian, so nobody walks through a
  // lamp post or a parked car on the near curb.
  // The near sidewalk lane (z -6.3) runs along the substation
  // fence and straight through the control room footprint, so the
  // building, transformers and SCADA desk are obstacles: walkers
  // sidestep behind the building instead of through it and into
  // the yard.
  cityPedObstacles.push({ minX: -3.8, maxX: 3.8, minZ: -6.9, maxZ: -2.1 });
  cityPedObstacles.push({ minX: -5.8, maxX: -2.2, minZ: -3.3, maxZ: -0.7 });
  cityPedObstacles.push({ minX: 2.2, maxX: 5.8, minZ: -3.3, maxZ: -0.7 });
  attachObstacles(cityPedestrians, cityPedObstacles);
  // Resolve any spawn overlap at build time, before the first frame,
  // so two people never start on top of each other even for a frame.
  separateCrowd(cityPedestrians);
}

// ---------- Mission map + travel (the adventure between missions) ----------
// The missions are NOT in one place: the reservoir is upstate, the
// substation is in Long Island City, the bridge is the Verrazzano. The
// player travels between them like Call of Duty / Mission Impossible -
// a map shows where he is and where he is going, then he drives there
// through the city before the next mission starts. This is the part
// that makes the game feel adventurous instead of a single room.
// The city map is the hub for EVERYTHING: the three mission places plus
// the clothing store, the car dealership, the mansion, the safe house,
// the hospital and the industrial area. Every place is spread far apart
// across the map, with real miles between them (a mile to a mile, like
// travelling across a city), and the player drives to each one.
// Types: mission (starts a mission), store (opens the store on a tab),
// home (enters the mansion / safe house), visit (a walk-around exterior).
const TRAVEL_PLACES = {
  reservoir: { name: 'Rondout Reservoir', short: 'Reservoir', x: 0.16, y: 0.10, desc: 'Upstate New York - the Delaware Line', type: 'mission', mission: 1 },
  hospital: { name: 'City Hospital', short: 'Hospital', x: 0.45, y: 0.12, desc: 'City hospital - the Bronx', type: 'visit', kind: 'hospital' },
  windtunnel: { name: 'Wind Tunnel Lab', short: 'Wind Tunnel', x: 0.44, y: 0.22, desc: 'Engineering lab - Morningside Heights', type: 'visit', kind: 'windtunnel' },
  hotels: { name: 'Hotels', short: 'Hotels', x: 0.56, y: 0.32, desc: 'A hotel suite - Midtown', type: 'home', kind: 'hotel' },
  marketstreet: { name: 'Market Street', short: 'Market St', x: 0.66, y: 0.24, desc: 'Market street - stalls and shops, Midtown', type: 'visit', kind: 'marketstreet' },
  symposium: { name: 'Symposium Hall', short: 'Symposium', x: 0.84, y: 0.32, desc: 'Symposium hall - Astoria, Queens', type: 'visit', kind: 'symposium' },
  astoria: { name: 'Real Astoria', short: 'Astoria', x: 0.90, y: 0.24, desc: 'Real Astoria, Queens - built from OpenStreetMap', type: 'visit', kind: 'astoria' },
  clothing: { name: 'Clothing Store', short: 'Clothing', x: 0.44, y: 0.44, desc: 'Buy clothes - Manhattan', type: 'store', tab: 'clothes' },
  dealership: { name: 'Car Dealership', short: 'Dealership', x: 0.70, y: 0.42, desc: 'Buy cars - Queens', type: 'store', tab: 'cars' },
  terminal: { name: 'Train Terminal', short: 'Terminal', x: 0.50, y: 0.50, desc: 'Grand Central - board the 4 train', type: 'home', kind: 'terminal' },
  substation: { name: 'Con Edison Substation', short: 'Substation', x: 0.68, y: 0.52, desc: 'Long Island City, Queens', type: 'mission', mission: 2 },
  mansion: { name: 'The Mansion', short: 'Mansion', x: 0.93, y: 0.55, desc: 'Your mansion - Long Island', type: 'home', kind: 'mansion' },
  carpark: { name: 'Car Park', short: 'Car Park', x: 0.58, y: 0.58, desc: 'Parking lot - Midtown South', type: 'visit', kind: 'carpark' },
  industry: { name: 'Industrial Area', short: 'Industry', x: 0.78, y: 0.62, desc: 'Water treatment plant', type: 'visit', kind: 'industry' },
  zama: { name: 'Zama HQ', short: 'Zama HQ', x: 0.42, y: 0.68, desc: 'Zama - confidential computing, SoHo', type: 'visit', kind: 'zama', landmark: true },
  court: { name: 'NYC Court', short: 'Court', x: 0.60, y: 0.72, desc: 'NYC Court - Foley Square, by Zama HQ', type: 'visit', kind: 'court', landmark: true },
  safehouse: { name: 'Safe House Apartment', short: 'Safe House', x: 0.72, y: 0.76, desc: 'Your safe house - Brooklyn', type: 'home', kind: 'safehouse' },
  airport: { name: 'Airport', short: 'Airport', x: 0.90, y: 0.84, desc: 'JFK - flights out', type: 'visit', kind: 'airport' },
  bridge: { name: 'Verrazzano Bridge', short: 'Bridge', x: 0.45, y: 0.88, desc: 'Verrazzano-Narrows, tonight', type: 'mission', mission: 3 },
  policestation: { name: 'NYPD Police Station', short: 'Police', x: 0.55, y: 0.38, desc: 'NYPD precinct - Midtown Manhattan', type: 'visit', kind: 'policestation' },
  navybarracks: { name: 'Navy Barracks', short: 'Navy Barracks', x: 0.60, y: 0.60, desc: 'US Naval barracks - Brooklyn Navy Yard', type: 'visit', kind: 'navybarracks' },
  fillingstation: { name: 'Filling Station', short: 'Fuel', x: 0.34, y: 0.60, desc: 'Fill your tank - 0.5 ZAMA for a full tank', type: 'visit', kind: 'fillingstation' },
  sensorvault: { name: 'Sensor Vault', short: 'Sensor Vault', x: 0.82, y: 0.70, desc: 'Underground water pressure sensors - under the treatment plant', type: 'visit', kind: 'sensorvault' }
};
// Miles between every pair of places (symmetric: look up either order).
// The far places are far: the reservoir is upstate, 85 miles from the
// substation; the hospital and the industrial area are far from each other
// and from the safe house, so the drive feels like a real distance.
const DISTANCES = {
  'reservoir>hospital': 38, 'reservoir>industry': 55, 'reservoir>mansion': 92, 'reservoir>dealership': 80,
  'reservoir>clothing': 78, 'reservoir>substation': 85, 'reservoir>safehouse': 84, 'reservoir>bridge': 95,
  'hospital>industry': 48, 'hospital>mansion': 58, 'hospital>dealership': 42, 'hospital>clothing': 35,
  'hospital>substation': 33, 'hospital>safehouse': 40, 'hospital>bridge': 44,
  'industry>mansion': 12, 'industry>dealership': 18, 'industry>clothing': 26, 'industry>substation': 30,
  'industry>safehouse': 34, 'industry>bridge': 38,
  'mansion>dealership': 8, 'mansion>clothing': 14, 'mansion>substation': 4, 'mansion>safehouse': 10, 'mansion>bridge': 12,
  'dealership>clothing': 5, 'dealership>substation': 6, 'dealership>safehouse': 8, 'dealership>bridge': 13,
  'clothing>substation': 2, 'clothing>safehouse': 4, 'clothing>bridge': 11,
  'substation>safehouse': 3, 'substation>bridge': 9,
  'safehouse>bridge': 7,
  // The four new places (airport, hotels, train terminal, car park):
  // each is far from the others, like a real city.
  'airport>reservoir': 88, 'airport>hospital': 55, 'airport>industry': 62, 'airport>mansion': 70,
  'airport>dealership': 48, 'airport>clothing': 40, 'airport>substation': 35, 'airport>safehouse': 28, 'airport>bridge': 32,
  'hotels>reservoir': 70, 'hotels>hospital': 28, 'hotels>industry': 30, 'hotels>mansion': 25,
  'hotels>dealership': 12, 'hotels>clothing': 8, 'hotels>substation': 15, 'hotels>safehouse': 18, 'hotels>bridge': 22,
  'terminal>reservoir': 75, 'terminal>hospital': 32, 'terminal>industry': 35, 'terminal>mansion': 30,
  'terminal>dealership': 10, 'terminal>clothing': 4, 'terminal>substation': 7, 'terminal>safehouse': 12, 'terminal>bridge': 16,
  'carpark>reservoir': 82, 'carpark>hospital': 38, 'carpark>industry': 40, 'carpark>mansion': 35,
  'carpark>dealership': 14, 'carpark>clothing': 10, 'carpark>substation': 8, 'carpark>safehouse': 6, 'carpark>bridge': 12,
  'airport>hotels': 38, 'airport>terminal': 30, 'airport>carpark': 22,
  'hotels>terminal': 10, 'hotels>carpark': 16, 'terminal>carpark': 9,
  // The four new places (wind tunnel lab, symposium hall, Zama HQ, NYC
  // Court): each is in its own part of the city, with real miles to the
  // other places. The court is one mile from Zama HQ, by design.
  'windtunnel>reservoir': 68, 'windtunnel>hospital': 6, 'windtunnel>industry': 22, 'windtunnel>mansion': 30,
  'windtunnel>dealership': 12, 'windtunnel>clothing': 6, 'windtunnel>substation': 8, 'windtunnel>safehouse': 14, 'windtunnel>bridge': 16,
  'windtunnel>airport': 24, 'windtunnel>hotels': 5, 'windtunnel>terminal': 4, 'windtunnel>carpark': 7,
  'symposium>reservoir': 78, 'symposium>hospital': 30, 'symposium>industry': 14, 'symposium>mansion': 18,
  'symposium>dealership': 6, 'symposium>clothing': 10, 'symposium>substation': 5, 'symposium>safehouse': 12, 'symposium>bridge': 20,
  'symposium>airport': 16, 'symposium>hotels': 12, 'symposium>terminal': 9, 'symposium>carpark': 11,
  'zama>reservoir': 82, 'zama>hospital': 34, 'zama>industry': 24, 'zama>mansion': 26,
  'zama>dealership': 10, 'zama>clothing': 4, 'zama>substation': 6, 'zama>safehouse': 8, 'zama>bridge': 12,
  'zama>airport': 22, 'zama>hotels': 6, 'zama>terminal': 3, 'zama>carpark': 4,
  'court>reservoir': 83, 'court>hospital': 35, 'court>industry': 25, 'court>mansion': 27,
  'court>dealership': 11, 'court>clothing': 5, 'court>substation': 7, 'court>safehouse': 9, 'court>bridge': 13,
  'court>airport': 23, 'court>hotels': 7, 'court>terminal': 4, 'court>carpark': 5,
  'windtunnel>symposium': 12, 'windtunnel>zama': 8, 'windtunnel>court': 9,
  'symposium>zama': 10, 'symposium>court': 11, 'zama>court': 1,
  // The three new places (police station, Navy barracks, sensor vault):
  // the police station is Midtown, the barracks is the Brooklyn Navy
  // Yard, the vault is under the treatment plant by the industry.
  'policestation>reservoir': 72, 'policestation>hospital': 30, 'policestation>industry': 32, 'policestation>mansion': 28,
  'policestation>dealership': 9, 'policestation>clothing': 6, 'policestation>substation': 7, 'policestation>safehouse': 11, 'policestation>bridge': 15,
  'policestation>airport': 26, 'policestation>hotels': 9, 'policestation>terminal': 5, 'policestation>carpark': 8,
  'policestation>windtunnel': 7, 'policestation>symposium': 10, 'policestation>zama': 3, 'policestation>court': 4,
  'navybarracks>reservoir': 80, 'navybarracks>hospital': 34, 'navybarracks>industry': 16, 'navybarracks>mansion': 20,
  'navybarracks>dealership': 8, 'navybarracks>clothing': 12, 'navybarracks>substation': 6, 'navybarracks>safehouse': 9, 'navybarracks>bridge': 14,
  'navybarracks>airport': 18, 'navybarracks>hotels': 14, 'navybarracks>terminal': 11, 'navybarracks>carpark': 10,
  'navybarracks>windtunnel': 13, 'navybarracks>symposium': 7, 'navybarracks>zama': 9, 'navybarracks>court': 10, 'navybarracks>policestation': 8,
  'sensorvault>reservoir': 85, 'sensorvault>hospital': 36, 'sensorvault>industry': 2, 'sensorvault>mansion': 14,
  'sensorvault>dealership': 15, 'sensorvault>clothing': 22, 'sensorvault>substation': 24, 'sensorvault>safehouse': 12, 'sensorvault>bridge': 30,
  'sensorvault>airport': 34, 'sensorvault>hotels': 26, 'sensorvault>terminal': 28, 'sensorvault>carpark': 24,
  'sensorvault>windtunnel': 20, 'sensorvault>symposium': 12, 'sensorvault>zama': 20, 'sensorvault>court': 21, 'sensorvault>policestation': 22, 'sensorvault>navybarracks': 10,
  // Market Street (Midtown): close to the Midtown places, far from upstate.
  'marketstreet>reservoir': 74, 'marketstreet>hospital': 28, 'marketstreet>industry': 20, 'marketstreet>mansion': 26,
  'marketstreet>dealership': 8, 'marketstreet>clothing': 2, 'marketstreet>substation': 9, 'marketstreet>safehouse': 11, 'marketstreet>bridge': 18,
  'marketstreet>airport': 30, 'marketstreet>hotels': 7, 'marketstreet>terminal': 3, 'marketstreet>carpark': 6,
  'marketstreet>windtunnel': 6, 'marketstreet>symposium': 10, 'marketstreet>zama': 4, 'marketstreet>court': 5,
  'marketstreet>policestation': 5, 'marketstreet>navybarracks': 12, 'marketstreet>sensorvault': 22,
  // Filling Station (west Midtown, on the drive road): close to the
  // Midtown places, so it is never a long drive away when the tank runs low.
  'fillingstation>reservoir': 76, 'fillingstation>hospital': 30, 'fillingstation>industry': 22, 'fillingstation>mansion': 28,
  'fillingstation>dealership': 9, 'fillingstation>clothing': 4, 'fillingstation>substation': 8, 'fillingstation>safehouse': 10, 'fillingstation>bridge': 17,
  'fillingstation>airport': 32, 'fillingstation>hotels': 8, 'fillingstation>terminal': 4, 'fillingstation>carpark': 7,
  'fillingstation>windtunnel': 7, 'fillingstation>symposium': 11, 'fillingstation>zama': 5, 'fillingstation>court': 6,
  'fillingstation>policestation': 6, 'fillingstation>navybarracks': 11, 'fillingstation>sensorvault': 24, 'fillingstation>marketstreet': 5,
  // Real Astoria (Queens): next to the Symposium Hall, a short drive
  // from the other Queens places, far from upstate.
  'astoria>reservoir': 78, 'astoria>hospital': 30, 'astoria>industry': 14, 'astoria>mansion': 18,
  'astoria>dealership': 6, 'astoria>clothing': 10, 'astoria>substation': 5, 'astoria>safehouse': 12, 'astoria>bridge': 20,
  'astoria>airport': 16, 'astoria>hotels': 12, 'astoria>terminal': 9, 'astoria>carpark': 11,
  'astoria>windtunnel': 12, 'astoria>symposium': 2, 'astoria>zama': 10, 'astoria>court': 11,
  'astoria>policestation': 10, 'astoria>navybarracks': 7, 'astoria>sensorvault': 12, 'astoria>marketstreet': 10,
  'astoria>fillingstation': 11
};
function getMiles(a, b) {
  if (a === b) return 0;
  return DISTANCES[a + '>' + b] || DISTANCES[b + '>' + a] || 10;
}
const MISSION_PLACE = { 1: 'reservoir', 2: 'substation', 3: 'bridge' };
// Mission times used to be fixed (1 day, 2 dusk, 3 night). They are
// gone on purpose: the whole of Act II now follows the live New York
// world clock (see applyNewYorkClock), so a mission looks like the
// real New York time when the player gets there.
let travelActive = false, travelT = 0, travelOnArrive = null, travelGroup = null, travelCars = [], travelPedestrians = [];
let travelStartWall = 0; // wall-clock start of the drive (see updateTravelDrive)
let travelDrivenMiles = 0; // miles actually driven forward on this leg; the drive ends when this reaches travelMiles
let travelMilesPerMetre = 0; // miles covered per metre driven forward on this leg
// Driving the car yourself: gas (W, or the on-screen GAS pedal),
// brake and reverse (S, or the BRAKE pedal: S brakes to a stop, then
// backs the car up), steering (A/D moves the car left/right across the
// road), and a camera view switch (C, or the View button) between the
// chase view and the in-car view. The car creeps at 3 m/s on its own;
// gas takes it to 12 m/s, reverse to 4 m/s. There is no countdown:
// the miles count down only by forward distance driven, so the drive
// ends when the miles reach zero, and the Skip button (or Escape)
// arrives at once. The car drives in its own lane: the right lane
// (x +4.5) for the player's direction of travel, the left lane
// (x -4.5) for oncoming traffic, never the middle of the road. The
// road is a wide multi-lane road, 15 m across (x -7.5 to 7.5): two
// lanes each way at x -4.5, -1.5 (oncoming) and +1.5, +4.5 (the
// player's direction), a yellow centre line, white lane dashes, a
// green bike lane each side, parked cars at the curbs and sidewalks
// beyond them, like the wide road in the reference video.
let driveSpeed = 0, driveView = 'chase';
let driveGear = { brakeDown: false, reversing: false }; // see driveSpeedStep
const DRIVE_LANE_X = 4.5; // right lane, the player's direction of travel
const DRIVE_ROAD_HALF = 7.5; // half the road width: the road runs x -7.5 to 7.5
const DRIVE_REVERSE_MAX = 4, DRIVE_STEER_SPEED = 2.5, DRIVE_STEER_MAX = 5.7; // parked row at x 7.6: car edge 6.53 stays clear
let driveCarX = DRIVE_LANE_X; // the car's lateral position on the road
const driveKeys = {};
let drivePedalGas = false, drivePedalBrake = false;
// A GAS click counts, not only a hold: he clicks the pedal with the
// mouse, again and again, and a 100 ms press barely moved the car
// before friction ate it, so forward looked broken (user recording
// 2026-12-13, Long Island City). Each GAS press drives forward for
// at least this long; holding GAS drives for as long as it is held.
// A BRAKE press cancels the pulse at once.
let driveGasPulseUntil = 0;
function gasPedalDown() { return drivePedalGas || performance.now() < driveGasPulseUntil; }
let driveControlsEl = null, driveKeyHandler = null, driveKeyUpHandler = null;
const DRIVE_MAX_SPEED = 12, DRIVE_CREEP_SPEED = 3, DRIVE_ROAD_LEN = 720;
// The player's own car in the drive, with the driver (player avatar)
// seated inside, so the player sees himself driving in third-person.
// The car is rebuilt each drive from the equipped car, and it lives in
// travelGroup, so it is hidden again when the drive ends (this also
// fixes the sedan mesh that used to stay stuck to the camera).
let driveCar = null;
let travelParkedBoxes = []; // { x0, z0, x1, z1 } of every parked car placed in the travel scene, for the driving collision check
// Object-vs-object collision on the streets (see the note at the top of
// attachObstacles in action.js): the obstacle boxes pedestrians must
// walk around, in the { minX, maxX, minZ, maxZ } form pointInObstacles
// reads, already inflated by a person-width margin (0.3 m) so the point
// test reads like a circle test. Collected where the dressing is placed
// and handed to the crowds at the end of each scene build.
let travelPedObstacles = [];
let cityPedObstacles = [];
let trekPedObstacles = [];
let travelCrossers = []; // the pedestrians crossing the mission road, for the traffic and driving checks
let travelThudAt = -10; // seconds (drive clock) of the last parked-car bump thud, so holding gas against a car does not thud every frame
// Trekking: some legs are done on foot. The trek is a real walk through
// the busy street (the green tiled MAIN ST, sidewalks, shops, parked
// cars, a traffic jam, pedestrians) from one end to a gold marker at the
// other end. No car, no skip - the player walks it with WASD.
let trekActive = false, trekGroup = null, trekPedestrians = [], trekOnArrive = null, trekToKey = null;
let trekDestX = 0, trekDestZ = -45;
// ---------- Sidewalk chatter: floating speech bubbles ----------
// Pedestrians talk to themselves while the player drives or walks
// past: a small white speech bubble over the head of the nearest
// couple, cycling short ambient lines every few seconds. Purely
// ambient: no dialogue, no missions, no interaction, and nobody
// leaves the sidewalk to do it. Each scene owns CHATTER_COUNT shared
// bubble sprites (not one per pedestrian), which follow the current
// nearest talkers, so the screen never clutters.
const CHATTER_LINES = [
  'Running late again.',
  'This traffic never ends.',
  'I need coffee.',
  'Did you see the lights go out?',
  'Almost there now.',
  'Cold out today.'
];
const CHATTER_COUNT = 2; // bubbles on screen at once
const CHATTER_SECS = 4; // seconds each pair of talkers holds the floor
const CHATTER_BUBBLE_Y = 2.2; // bubble centre height above the talker's feet
function makeSpeechBubble() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
  sprite.scale.set(2.4, 0.75, 1);
  sprite.visible = false;
  const bubble = { sprite, canvas: c, tex, line: '' };
  bubble.setText = function (line) {
    if (line === bubble.line) return;
    bubble.line = line;
    try {
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, 512, 160);
      // White rounded bubble with a small tail at the bottom centre.
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#222222'; ctx.lineWidth = 4;
      const r = 28, x0 = 6, y0 = 6, x1 = 506, y1 = 122;
      ctx.beginPath();
      ctx.moveTo(x0 + r, y0);
      ctx.lineTo(x1 - r, y0); ctx.arcTo(x1, y0, x1, y0 + r, r);
      ctx.lineTo(x1, y1 - r); ctx.arcTo(x1, y1, x1 - r, y1, r);
      ctx.lineTo(276, y1); ctx.lineTo(256, 152); ctx.lineTo(236, y1);
      ctx.lineTo(x0 + r, y1); ctx.arcTo(x0, y1, x0, y1 - r, r);
      ctx.lineTo(x0, y0 + r); ctx.arcTo(x0, y0, x0 + r, y0, r);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      // Dark text, shrunk until it fits the bubble.
      ctx.fillStyle = '#222222'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      let px = 46;
      ctx.font = 'bold ' + px + 'px Arial';
      while (px > 24 && ctx.measureText(line).width > 460) { px -= 2; ctx.font = 'bold ' + px + 'px Arial'; }
      ctx.fillText(line, 256, 64);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      tex.needsUpdate = true;
    } catch (e) { /* a bubble that cannot draw stays hidden */ }
  };
  return bubble;
}
function createChatterBubbles(parent, store) {
  if (store.length) return;
  for (let i = 0; i < CHATTER_COUNT; i++) {
    const b = makeSpeechBubble();
    parent.add(b.sprite);
    store.push(b);
  }
}
function hideChatter(bubbles) {
  for (const b of bubbles || []) { try { b.sprite.visible = false; } catch (e) { /* ignore */ } }
}
// Pick the nearest visible pedestrians to (refX, refZ) every
// CHATTER_SECS and show one bubble over each, then follow them as
// they walk. state is { timer, picks, lineIdx } owned by the caller.
function updateChatter(state, list, bubbles, dt, refX, refZ) {
  if (!list || !list.length || !bubbles || !bubbles.length) return;
  state.timer -= dt;
  if (state.timer <= 0) {
    state.timer = CHATTER_SECS;
    const scored = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.group || p.group.visible === false) continue;
      const px = (p.x !== undefined) ? p.x : p.group.position.x;
      const pz = (p.z !== undefined) ? p.z : p.group.position.z;
      const dx = px - refX, dz = pz - refZ;
      scored.push({ i, d: dx * dx + dz * dz });
    }
    scored.sort((a, b) => a.d - b.d);
    state.picks = scored.slice(0, bubbles.length).map(s => s.i);
    state.lineIdx = (state.lineIdx || 0) + 1;
    for (let b = 0; b < bubbles.length; b++) {
      if (b < state.picks.length) bubbles[b].setText(CHATTER_LINES[(state.lineIdx + b) % CHATTER_LINES.length]);
    }
  }
  for (let b = 0; b < bubbles.length; b++) {
    const bubble = bubbles[b];
    const pi = state.picks ? state.picks[b] : undefined;
    const p = (pi !== undefined) ? list[pi] : null;
    if (!p || !p.group || p.group.visible === false) { bubble.sprite.visible = false; continue; }
    bubble.sprite.visible = true;
    bubble.sprite.position.set(p.group.position.x, p.group.position.y + CHATTER_BUBBLE_Y, p.group.position.z);
  }
}
let travelChatterBubbles = [], cityChatterBubbles = [], trekChatterBubbles = [];
let travelChatter = { timer: 0, picks: [], lineIdx: 0 };
let cityChatter = { timer: 0, picks: [], lineIdx: 0 };
let trekChatter = { timer: 0, picks: [], lineIdx: 0 };
let travelMapEl = null;
let travelToKey = null, travelMiles = 0, travelLastMilesShown = -1;
let travelFuelCounted = 0; // miles of this drive already charged to the tank
let mapFromKey = 'reservoir', mapSelectedKey = null, pendingMission = null;
let currentPlaceKey = 'reservoir';
let missionsDone = { 1: false, 2: false, 3: false };
let travelWindowMats = [];
// Drive areas: New York is not one street. Each destination sits in
// its own part of the city, and the drive to it is dressed for that
// part - country road upstate, Manhattan avenues, Queens brick and
// elevated track, Brooklyn brownstones, the bridge waterfront - so a
// drive reads as crossing a real city, not replaying one street.
// The road, traffic, parked cars, trees and lamps are shared; the
// buildings and roadside dressing live in one group per area and
// applyDriveArea shows only the destination's group.
const DRIVE_AREAS = {
  reservoir: 'upstate', mansion: 'upstate',
  bridge: 'bridge',
  substation: 'queens', symposium: 'queens', dealership: 'queens', airport: 'queens', industry: 'queens', sensorvault: 'queens',
  safehouse: 'brooklyn', navybarracks: 'brooklyn'
};
const AREA_NAMES = {
  reservoir: 'RONDOUT - UPSTATE NEW YORK', mansion: 'LONG ISLAND',
  bridge: 'VERRAZZANO-NARROWS BRIDGE',
  substation: 'LONG ISLAND CITY, QUEENS', symposium: 'ASTORIA, QUEENS', dealership: 'QUEENS', airport: 'JFK AIRPORT, QUEENS', industry: 'QUEENS', sensorvault: 'QUEENS',
  safehouse: 'BROOKLYN', navybarracks: 'BROOKLYN NAVY YARD',
  hospital: 'THE BRONX', windtunnel: 'MORNINGSIDE HEIGHTS', zama: 'SOHO, MANHATTAN', court: 'FOLEY SQUARE, MANHATTAN',
  hotels: 'MIDTOWN, MANHATTAN', marketstreet: 'MIDTOWN, MANHATTAN', clothing: 'MANHATTAN', terminal: 'GRAND CENTRAL, MANHATTAN',
  carpark: 'MIDTOWN SOUTH, MANHATTAN', policestation: 'MIDTOWN, MANHATTAN', fillingstation: 'MIDTOWN, MANHATTAN'
};
const AREA_DEFAULT_NAMES = { manhattan: 'MANHATTAN', queens: 'QUEENS', brooklyn: 'BROOKLYN', upstate: 'UPSTATE NEW YORK', bridge: 'VERRAZZANO-NARROWS' };
let driveAreaGroups = {};
let driveCityPaint = null;
let driveAreaSign = null;
function driveAreaFor(toKey) { return DRIVE_AREAS[toKey] || 'manhattan'; }
function areaNameFor(toKey) { return AREA_NAMES[toKey] || AREA_DEFAULT_NAMES[driveAreaFor(toKey)] || 'MANHATTAN'; }
// Dress the drive for the destination's part of New York: show only
// that area's buildings, keep the city road paint (bike lanes, MAIN
// ST, crosswalk) and sidewalk crowds off the country road and the
// bridge approach, and name the area on the sign at the road start.
function applyDriveArea(toKey) {
  const area = driveAreaFor(toKey);
  for (const k of Object.keys(driveAreaGroups)) driveAreaGroups[k].visible = k === area;
  const city = area !== 'upstate' && area !== 'bridge';
  if (driveCityPaint) driveCityPaint.visible = city;
  for (const p of travelPedestrians) { try { p.group.visible = city; } catch (e) { /* ignore */ } }
  const name = areaNameFor(toKey);
  if (driveAreaSign && driveAreaSign.userData.areaName !== name) {
    try {
      const old = driveAreaSign.material.map;
      driveAreaSign.material.map = boardFaceTexture(name, '', 10, 2.4);
      driveAreaSign.material.needsUpdate = true;
      if (old) old.dispose();
    } catch (e) { /* the sign is dressing; never break a drive */ }
    driveAreaSign.userData.areaName = name;
  }
}
// Street lights: real cobra-head lamps (pole, curved arm, lamp head,
// glowing underside, pool of light on the road). Their glow follows the
// time of day: off in daylight, on at dusk, brightest at night. Every
// lamp built by makeStreetLight registers its glowing parts here so
// setTimeOfDay can switch them all at once.
let travelLamps = [];
function applyLampState(lamp, mode) {
  const on = (mode === 'day' || mode === 'morning') ? 0 : mode === 'dusk' ? 0.6 : 1;
  try { lamp.headMat.emissiveIntensity = on * 1.9; } catch (e) { /* ignore */ }
  try { lamp.glowMat.opacity = on * 0.75; } catch (e) { /* ignore */ }
  try { lamp.poolMat.opacity = on * 0.4; } catch (e) { /* ignore */ }
}
// A real street lamp: a tapered pole on a base, a curved arm that sweeps
// out over the road, a cobra-head housing with a glowing underside, a
// soft glow sprite, and a pool of light on the road below the head. The
// lamp is built facing local +z (arm and head toward +z); rotate the
// group so the arm reaches over the road. poolY is the road surface
// height, so the pool sits just above the road and never z-fights it.
function makeStreetLight(rotY, poolY) {
  const g = new THREE.Group();
  const metal = stdMat({ color: 0x3a4046, metalness: 0.7, roughness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.4, 10), metal);
  base.position.set(0, 0.2, 0); base.castShadow = true; g.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 5.2, 10), metal);
  pole.position.set(0, 2.8, 0); pole.castShadow = true; g.add(pole);
  // Curved arm: a quarter torus from the pole top (0, 5.4, 0) sweeping
  // out to the head at (0, 4.3, 1.1).
  const arm = new THREE.Mesh(new THREE.TorusGeometry(1.1, 0.055, 8, 14, Math.PI / 2), metal);
  arm.rotation.y = -Math.PI / 2; arm.position.set(0, 4.3, 0); arm.castShadow = true; g.add(arm);
  // Cobra head: a dark housing, slightly tilted down toward the road,
  // with a warm glowing panel underneath.
  const head = new THREE.Group(); head.position.set(0, 4.25, 1.15); head.rotation.x = 0.12; g.add(head);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.14, 0.8), stdMat({ color: 0x2a2e33, metalness: 0.6, roughness: 0.4 }));
  housing.castShadow = true; head.add(housing);
  const headMat = new THREE.MeshStandardMaterial({ color: 0x8a7a5a, emissive: 0xffd9a0, emissiveIntensity: 0, roughness: 0.4 });
  const panel = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.62), headMat);
  panel.position.set(0, -0.08, 0); head.add(panel);
  const glowMat = new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffe9a8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const glow = new THREE.Sprite(glowMat); glow.scale.set(3.6, 3.6, 1); glow.position.set(0, 4.1, 1.15); g.add(glow);
  const poolMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
  const pool = new THREE.Mesh(new THREE.CircleGeometry(3.6, 24), poolMat);
  pool.rotation.x = -Math.PI / 2; pool.position.set(0, poolY === undefined ? 0.06 : poolY, 1.15); g.add(pool);
  g.rotation.y = rotY || 0;
  const lamp = { group: g, headMat, glowMat, poolMat };
  travelLamps.push(lamp);
  applyLampState(lamp, currentTimeMode);
  return lamp;
}
// The US flag: 13 stripes and a blue canton with stars, drawn on canvas
// so it needs no texture file. The plane hangs from a pole by its left
// edge (position the mesh so x 0 is the pole).
function makeUSFlag() {
  const c = document.createElement('canvas'); c.width = 150; c.height = 90;
  const ctx = c.getContext('2d');
  for (let i = 0; i < 13; i++) { ctx.fillStyle = i % 2 === 0 ? '#b22234' : '#f2f2f2'; ctx.fillRect(0, i * 90 / 13, 150, 90 / 13 + 1); }
  ctx.fillStyle = '#3c3b6e'; ctx.fillRect(0, 0, 60, 90 * 7 / 13);
  ctx.fillStyle = '#f2f2f2';
  for (let r = 0; r < 5; r++) for (let col = 0; col < 6; col++) { ctx.beginPath(); ctx.arc(5 + col * 10, 5 + r * 10, 1.8, 0, Math.PI * 2); ctx.fill(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.9), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 }));
  flag.position.set(0.75, 0, 0);
  return flag;
}
// Uniformed forces: a police officer or a sailor. The realistic Ara
// uniform models wear the uniform already (navy police uniform with
// cap and gold badge; white sailor dress with navy neck scarf), so
// no primitive kit is added on top of them. The coat and leg colours
// below only dress the hidden primitive stand-in used until the
// models load, and the cap/badge kit in dressUniform is the fallback
// for a figure that is not an Ara uniform model. The uniform is
// tracked on the person, so if the crowd upgrade swaps the body for
// a rigged one later, the uniform can be re-applied (see
// updateOfficer).
const OFFICER_SKINS = [0x2a1a12, 0x6b4a2f, 0xc89b7a, 0xe8b88a];
function dressUniform(p, kind) {
  if (!p || !p.group) return;
  // Ara uniform model: cap, badge and uniform are baked in. Adding
  // the primitive kit would put a second cap and badge on him.
  if (p.kind === 'police' || p.kind === 'sailor' || p.kind === 'security') {
    p.uniform = kind; p.uniformGroup = p.group;
    return;
  }
  const front = p.rigged ? -1 : 1;
  const old = [];
  p.group.traverse(o => { if (o.userData && o.userData.uniformPart) old.push(o); });
  for (const o of old) { if (o.parent) o.parent.remove(o); }
  const g = p.group;
  if (kind === 'police') {
    const capMat = new THREE.MeshStandardMaterial({ color: 0x1a2a4a, roughness: 0.85 });
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.09, 12), capMat);
    crown.position.set(0, 1.7, 0); crown.userData.uniformPart = true; g.add(crown);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.02, 0.14), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4 }));
    brim.position.set(0, 1.66, front * 0.17); brim.userData.uniformPart = true; g.add(brim);
    const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 12), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.25 }));
    badge.rotation.x = Math.PI / 2; badge.position.set(-0.1, 1.28, front * 0.16); badge.userData.uniformPart = true; g.add(badge);
    g.traverse(o => { if (o.isMesh && o.material && o.material.name && o.material.name.indexOf('casualsuit') !== -1) o.material = new THREE.MeshStandardMaterial({ color: 0x1a2a4a, roughness: 0.9 }); });
  } else if (kind === 'navy') {
    const capMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.85 });
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.12, 12), capMat);
    cup.position.set(0, 1.7, 0); cup.userData.uniformPart = true; g.add(cup);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.03), new THREE.MeshStandardMaterial({ color: 0x1a2a4a, roughness: 0.9 }));
    neck.position.set(0, 1.42, front * 0.15); neck.userData.uniformPart = true; g.add(neck);
    g.traverse(o => { if (o.isMesh && o.material && o.material.name && o.material.name.indexOf('casualsuit') !== -1) o.material = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.9 }); });
  }
  p.uniform = kind; p.uniformGroup = p.group;
}
function makeOfficer(kind, opts) {
  const o = Object.assign({}, opts);
  // The realistic Ara uniform model for the role (see crowd.js
  // UNIFORM_DEFS); coat and leg colours dress only the hidden
  // primitive stand-in until the models load.
  o.kind = kind === 'police' ? 'police' : 'sailor';
  if (kind === 'police') { o.coatColor = 0x1a2a4a; o.legColor = 0x141c28; }
  else { o.coatColor = 0xf2f2f2; o.legColor = 0xe8e8e8; }
  if (o.skinColor === undefined) o.skinColor = OFFICER_SKINS[Math.floor(Math.random() * OFFICER_SKINS.length)];
  const p = makePedestrian(o);
  if (p) dressUniform(p, kind);
  return p;
}
function updateOfficer(p, dt) {
  if (!p) return;
  updatePedestrian(p, dt);
  if (p.uniform && p.group !== p.uniformGroup) dressUniform(p, p.uniform);
}
let currentTimeMode = 'day';
window.__lsTravelActive = false;

// Live New York world clock: the open world runs on the real time in
// New York, not the player's local time. A player logging in from
// Lagos in the morning sees New York in the morning (or afternoon, or
// night - whatever it really is there). The browser's Intl timezone
// API does the conversion, including daylight saving, so no offset
// table is kept here. Modes: morning 05-10, day 10-16, dusk 16-20,
// night 20-05. The clock is checked every 30 s of wall time from the
// frame loop, so the world follows the world clock while he plays,
// and the HUD readout shows the New York time.
const NY_TIME_ZONE = 'America/New_York';
let nyClockFmt = null;
function getNewYorkNow() {
  // Test hook: the harness pins the New York time with
  // window.__lsNYClockTest = { hour, minute }.
  try { const t = window.__lsNYClockTest; if (t && typeof t.hour === 'number') return { hour: t.hour, minute: t.minute || 0 }; } catch (e) { /* ignore */ }
  try {
    if (!nyClockFmt) nyClockFmt = new Intl.DateTimeFormat('en-US', { timeZone: NY_TIME_ZONE, hour: 'numeric', minute: 'numeric', hour12: false });
    const parts = nyClockFmt.formatToParts(new Date());
    let hour = 0, minute = 0;
    for (const p of parts) { if (p.type === 'hour') hour = parseInt(p.value, 10); if (p.type === 'minute') minute = parseInt(p.value, 10); }
    if (hour === 24) hour = 0; // hour12 false can return 24 for midnight
    return { hour, minute };
  } catch (e) { const d = new Date(); return { hour: d.getHours(), minute: d.getMinutes() }; }
}
function nyModeForHour(hour) {
  if (hour >= 5 && hour < 10) return 'morning';
  if (hour >= 10 && hour < 16) return 'day';
  if (hour >= 16 && hour < 20) return 'dusk';
  return 'night';
}
function nyClockLabel(hour, minute) {
  const ap = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return h12 + ':' + String(minute).padStart(2, '0') + ' ' + ap;
}
let nyClockEl = null;
let lastNyClockCheck = 0;
function applyNewYorkClock(force) {
  const now = getNewYorkNow();
  const mode = nyModeForHour(now.hour);
  if (force || mode !== currentTimeMode) setTimeOfDay(mode);
  // HUD readout: a small unobtrusive New York time chip at the bottom
  // of the HUD, so the player can see the world clock working.
  try {
    if (!nyClockEl) {
      nyClockEl = document.createElement('div');
      nyClockEl.id = 'nyClock';
      nyClockEl.style.cssText = 'margin-top:8px;font-size:12px;letter-spacing:1px;color:#9fb8c8;';
      const hud = document.getElementById('hud');
      if (hud) hud.appendChild(nyClockEl); else return;
    }
    nyClockEl.textContent = 'NEW YORK ' + nyClockLabel(now.hour, now.minute) + ' - ' + mode.toUpperCase();
  } catch (e) { /* HUD readout is best effort */ }
}
function hideNyClock() { try { if (nyClockEl) nyClockEl.style.display = 'none'; } catch (e) { /* ignore */ } }
function showNyClock() { try { if (nyClockEl) nyClockEl.style.display = ''; } catch (e) { /* ignore */ } }

// Day and night in Act II follow the live New York world clock (see
// applyNewYorkClock): morning, day, dusk and night, with the sky, sun,
// moon, fog, window glow and streetlights all changing, so the time is
// obvious. Act I stays dark (train blackout) and Act III is dawn (its
// own module); neither is touched by the clock.
function setTimeOfDay(mode) {
  currentTimeMode = mode;
  const winGlow = (mode === 'day' || mode === 'morning') ? 0.03 : mode === 'dusk' ? 0.55 : 0.85;
  for (const m of travelWindowMats) { try { m.emissiveIntensity = winGlow; } catch (e) { /* ignore */ } }
  for (const l of travelLamps) applyLampState(l, mode);
  if (mode === 'day') {
    scene.background.set(0x87b5d9); // bright blue sky
    scene.fog.color.set(0x87b5d9); scene.fog.density = 0.008;
    sun.intensity = 1.8; sun.color.set(0xfff2d8); sun.position.set(12, 20, 8);
    moon.intensity = 0;
    hemi.intensity = 0.6; hemi.color.set(0xbfd8ff); hemi.groundColor.set(0x8a7a5a);
    ambient.intensity = 0.5;
    nightLight.intensity = 0;
  } else if (mode === 'morning') {
    scene.background.set(0xa8c6e8); // pale morning blue sky
    scene.fog.color.set(0xa8c6e8); scene.fog.density = 0.009;
    sun.intensity = 1.2; sun.color.set(0xffd9a0); sun.position.set(18, 7, 4); // low eastern sun
    moon.intensity = 0;
    hemi.intensity = 0.5; hemi.color.set(0xcfe0f5); hemi.groundColor.set(0x8a7a5a);
    ambient.intensity = 0.42;
    nightLight.intensity = 0;
  } else if (mode === 'dusk') {
    scene.background.set(0x2a1e33); // dusky purple-orange evening
    scene.fog.color.set(0x2a1e33); scene.fog.density = 0.012;
    sun.intensity = 0.58; sun.color.set(0xff8a3c); sun.position.set(-14, 6, 8);
    moon.intensity = 0.15;
    // Dusk stays dusky, but the fill light is high enough that the
    // substation yard (lot, fence, control room, guards) reads from
    // the seated arrival view instead of sinking into silhouette
    // against the lit shops beyond it. Toned down a touch from
    // 0.65/0.4/0.4: the yard read bright and daylike on the live
    // check; the floodlights carry the yard, the fill just lifts it.
    hemi.intensity = 0.44; hemi.color.set(0x8a6a9a); hemi.groundColor.set(0x3a2a22);
    ambient.intensity = 0.42;
    nightLight.intensity = 55;
  } else { // night
    // Night stays night (dark sky, lit windows, lamps on), but the
    // fill is high enough to walk, drive and record: the old
    // 0.12 ambient / 0.15 hemi left Queensboro Plaza and Astoria
    // too dark to see, with the lamps only faking their glow.
    scene.background.set(0x0a1220);
    scene.fog.color.set(0x0a1220); scene.fog.density = 0.009;
    sun.intensity = 0.08; sun.color.set(0xfff2d8); sun.position.set(12, 20, 8);
    moon.intensity = 1.15;
    hemi.intensity = 0.4; hemi.color.set(0x9db8d4); hemi.groundColor.set(0x2a2418);
    ambient.intensity = 0.36;
    nightLight.intensity = 95;
  }
}

// Low-rise street-front shops lining the left side of the drive road:
// 2-3 storeys, fronts at x -9.1 just behind the sidewalk, ground-floor
// shopfronts with glass, doors and striped awnings. Each building is
// about 20 m along the road with two shopfronts (each 8-12 m wide), so a
// row of about 290 m holds 12 buildings. Gaps are left at the two gas
// stations so they stay visible from the road. palette is a shared
// skyFacadePalette (registered, so the window glow follows the time of day).
function makeMarketShopRow(zTop, zBottom, palette, startIdx, parent) {
  const host = parent || travelGroup;
  const shopNames = ['CAFE', 'DELI', 'BAKERY', 'PHARMACY', 'FLOWERS', 'BOOKS', 'PIZZA', 'MARKET'];
  const awnCols = [0xc0392b, 0x2e6fb0, 0x2e7a4a, 0xc07a1a, 0x7a2e5a, 0x3a3a3a, 0xd8b13a, 0x2e6a7a];
  const mats = [palette[2], palette[3], palette[4], palette[5]];
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x2a4a6a, roughness: 0.15, metalness: 0.4 });
  const doorMat = stdMat({ color: 0x2a2118, roughness: 0.7 });
  const corniceMat = stdMat({ color: 0xe8ecef, roughness: 0.9 });
  let n = 0;
  for (let zc = zTop - 12; zc >= zBottom + 12; zc -= 24) {
    if (Math.abs(zc + 90) < 16 || Math.abs(zc + 560) < 16) continue; // keep the gas stations visible
    const h = 6 + (n % 3) * 1.5;
    const shop = new THREE.Mesh(new THREE.BoxGeometry(5, h, 20), mats[(startIdx + n) % mats.length]);
    shop.position.set(-11.6, h / 2, zc); shop.castShadow = true; host.add(shop);
    const cornice = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.25, 20.3), corniceMat);
    cornice.position.set(-11.6, h + 0.1, zc); host.add(cornice);
    // A dark base plinth along the road face, so the shop meets the
    // sidewalk with a real base instead of a flat wall ending at the ground.
    const shopBase = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.6, 20.1), facadeBaseMat);
    shopBase.position.set(-9.05, 0.3, zc); shopBase.userData.facadePart = 'base'; host.add(shopBase);
    // A raised parapet panel on the roof front of every other shop, so
    // the roofline varies from shop to shop instead of one flat line.
    if (n % 2 === 0) {
      const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.7, 8), facadeCorniceMat);
      parapet.position.set(-9.15, h + 0.45, zc); parapet.userData.facadePart = 'parapet'; host.add(parapet);
    }
    for (let j = 0; j < 2; j++) {
      const fz = zc - 5 + j * 10;
      // A real framed window: a pale trim box proud of the wall, dark
      // glass recessed behind it, and a sill under it. The glass no
      // longer sits flush on the flat wall.
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.6, 4.1), facadeTrimMat);
      trim.position.set(-9.03, 1.4, fz - 1.5); trim.userData.facadePart = 'trim'; host.add(trim);
      const glass = new THREE.Mesh(new THREE.PlaneGeometry(3.5, 2.2), glassMat);
      glass.position.set(-9.06, 1.4, fz - 1.5); glass.rotation.y = Math.PI / 2; glass.userData.facadePart = 'glass'; host.add(glass);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.14, 4.1), facadeTrimMat);
      sill.position.set(-9.02, 0.28, fz - 1.5); sill.userData.facadePart = 'trim'; host.add(sill);
      const doorTrim = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.5, 1.4), facadeTrimMat);
      doorTrim.position.set(-9.03, 1.25, fz + 2.5); doorTrim.userData.facadePart = 'trim'; host.add(doorTrim);
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 1.0), doorMat);
      door.position.set(-9.05, 1.1, fz + 2.5); host.add(door);
      const awn = makeShopAwning(awnCols[(startIdx + n * 2 + j) % awnCols.length], shopNames[(startIdx + n * 2 + j) % shopNames.length]);
      awn.position.set(-9.0, 0, fz); awn.rotation.y = Math.PI / 2; host.add(awn);
    }
    n++;
  }
}

// Upstate country road: fields, hills, fences, dense trees, a few
// farmhouses and barns, utility poles, and the reservoir with its dam
// wall near the far end. No city paint, no crowds - open country
// between the city and Rondout.
function buildUpstateDrive(g) {
  const fieldCols = [0x4a6a34, 0x5a7a3a, 0x6a7a3a, 0x7a6a3a, 0x3f5f30];
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(60, 120), stdMat({ color: fieldCols[(i + (side > 0 ? 2 : 0)) % fieldCols.length], roughness: 1 }));
      f.rotation.x = -Math.PI / 2;
      f.position.set(side * 35, 0.0, -60 - i * 120);
      f.receiveShadow = true; g.add(f);
    }
  }
  // Rolling hills far out on both sides.
  for (let i = 0; i < 10; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const hill = new THREE.Mesh(new THREE.SphereGeometry(18 + Math.random() * 14, 12, 8), stdMat({ color: 0x3a5a30, roughness: 1 }));
    hill.scale.y = 0.18;
    hill.position.set(side * (55 + Math.random() * 25), 0, -40 - i * 70);
    g.add(hill);
  }
  // Wooden fences along both road edges: posts and two rails.
  const fenceMat = stdMat({ color: 0x6a4a2e, roughness: 0.95 });
  for (const side of [-1, 1]) {
    for (const ry of [0.45, 0.85]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 720), fenceMat);
      rail.position.set(side * 8.6, ry, -360); g.add(rail);
    }
    for (let z = -6; z >= -714; z -= 12) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.0, 0.12), fenceMat);
      post.position.set(side * 8.6, 0.5, z); g.add(post);
    }
  }
  // Dense trees beyond the fences.
  for (let z = -14; z >= -700; z -= 11) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.35) continue;
      const tree = makeStreetTree();
      const sc = 1.2 + Math.random() * 0.9;
      tree.scale.set(sc, sc, sc);
      tree.position.set(side * (8 + Math.random() * 14), 0, z + (Math.random() * 6 - 3));
      g.add(tree);
    }
  }
  // Utility poles down the west side.
  const poleMat = stdMat({ color: 0x4a3a28, roughness: 0.95 });
  for (let z = -30; z >= -690; z -= 36) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 7, 8), poleMat);
    pole.position.set(-8.6, 3.5, z); pole.castShadow = true; g.add(pole);
    const cross = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.1), poleMat);
    cross.position.set(-8.6, 6.4, z); g.add(cross);
  }
  // A few farmhouses and barns, set back from the road.
  const houseCols = [0xe8e0d0, 0xd8c8a8, 0xc8b898];
  for (const [hx, hz, barn] of [[-16, -120, false], [18, -260, true], [-20, -420, false], [16, -540, true]]) {
    const w = barn ? 7 : 5, h = barn ? 4 : 3.2, d = barn ? 9 : 6;
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stdMat({ color: barn ? 0x8a2a22 : houseCols[Math.floor(Math.random() * houseCols.length)], roughness: 0.95 }));
    body.position.set(hx, h / 2, hz); body.castShadow = true; g.add(body);
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.18, d * 0.62), stdMat({ color: 0x4a3a2e, roughness: 0.95 }));
    r1.position.set(hx, h + 0.7, hz - d * 0.22); r1.rotation.x = 0.55; g.add(r1);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, 0.18, d * 0.62), stdMat({ color: 0x4a3a2e, roughness: 0.95 }));
    r2.position.set(hx, h + 0.7, hz + d * 0.22); r2.rotation.x = -0.55; g.add(r2);
  }
  // The reservoir near the far end (west side) with its dam wall.
  const water = new THREE.Mesh(new THREE.PlaneGeometry(70, 170), stdMat({ color: 0x2a5a7a, roughness: 0.25, metalness: 0.3 }));
  water.rotation.x = -Math.PI / 2; water.position.set(-45, 0.05, -635); g.add(water);
  const dam = new THREE.Mesh(new THREE.BoxGeometry(60, 4, 3), stdMat({ color: 0x8a8a84, roughness: 0.95 }));
  dam.position.set(-40, 2, -552); dam.castShadow = true; g.add(dam);
}
// Queens: lower brick blocks, an elevated train structure down the
// east side, warehouses toward the far end - the borough of brick,
// track steel and industry (Long Island City, Astoria, JFK).
function buildQueensDrive(g) {
  const brickMats = ['#7a4636', '#8a5a44', '#6a4a3a', '#9a6a50'].map(base => {
    const tex = skyscraperFacadeTexture(base, 5, 8, 0.3);
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.4, roughness: 0.9 });
    travelWindowMats.push(m);
    return m;
  });
  const roofMat = stdMat({ color: 0x3a3f44, roughness: 0.95 });
  for (let z = -12; z >= -700; z -= 16) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.18) continue;
      if (side === 1 && Math.random() < 0.5) continue; // the elevated line takes the east side
      const w = 8 + Math.random() * 6, h = 9 + Math.random() * 6, d = 8 + Math.random() * 3;
      const mat = brickMats[Math.floor(Math.random() * brickMats.length)];
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [mat, mat, roofMat, roofMat, mat, mat]);
      b.position.set(side * (11 + w / 2 + Math.random() * 2), h / 2, z + (Math.random() * 4 - 2));
      b.castShadow = true; g.add(b);
      // Real depth on the road face: a proud cornice at the top, a dark
      // base at the bottom, and a ground-floor window band with a pale
      // trim frame and dark glass recessed behind it. The upper floors
      // keep the framed-window texture. Footprint unchanged.
      const qFaceX = b.position.x - side * (w / 2);
      const qCornice = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.3, d + 0.3), facadeCorniceMat);
      qCornice.position.set(b.position.x, h + 0.12, b.position.z); qCornice.userData.facadePart = 'cornice'; g.add(qCornice);
      const qBase = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 1.0, d + 0.2), facadeBaseMat);
      qBase.position.set(b.position.x, 0.5, b.position.z); qBase.userData.facadePart = 'base'; g.add(qBase);
      const qTrim = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.7, w * 0.55), facadeTrimMat);
      qTrim.position.set(qFaceX - side * 0.05, 2.1, b.position.z); qTrim.userData.facadePart = 'trim'; g.add(qTrim);
      const qGlass = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.55 - 0.5, 1.3), facadeGlassMat);
      qGlass.position.set(qFaceX - side * 0.09, 2.1, b.position.z);
      qGlass.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; qGlass.userData.facadePart = 'glass'; g.add(qGlass);
      const qSill = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, w * 0.55), facadeTrimMat);
      qSill.position.set(qFaceX - side * 0.08, 1.2, b.position.z); qSill.userData.facadePart = 'trim'; g.add(qSill);
      if (Math.random() < 0.3) {
        const qAwn = makeShopAwning([0xc0392b, 0x2e6fb0, 0x2e7a4a, 0xc07a1a][Math.floor(Math.random() * 4)], null);
        qAwn.position.set(qFaceX, 0, b.position.z);
        qAwn.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        g.add(qAwn);
      }
      if (Math.random() < 0.35) { const wt = makeWaterTower(); wt.position.set(b.position.x, h, b.position.z); g.add(wt); }
    }
  }
  // Elevated structure: steel pillars and a track bed down the east
  // side, with a train standing on it.
  const steel = stdMat({ color: 0x4a5058, metalness: 0.7, roughness: 0.45 });
  for (let z = -8; z >= -712; z -= 12) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 6.2, 0.5), steel);
    p.position.set(9.5, 3.1, z); p.castShadow = true; g.add(p);
  }
  const bed = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.4, 720), steel);
  bed.position.set(9.5, 6.4, -360); g.add(bed);
  for (const rx of [8.9, 10.1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 720), stdMat({ color: 0x8a949c, metalness: 0.8, roughness: 0.35 }));
    rail.position.set(rx, 6.66, -360); g.add(rail);
  }
  const trainMat = stdMat({ color: 0xb8bcc0, metalness: 0.6, roughness: 0.4 });
  const trainWin = new THREE.MeshStandardMaterial({ color: 0x2a2010, emissive: 0xffd9a0, emissiveIntensity: 0.7, roughness: 0.3 });
  for (const tz of [-180, -430]) {
    for (let c = 0; c < 3; c++) {
      const car = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.6, 14), trainMat);
      car.position.set(9.5, 8.0, tz - c * 15); car.castShadow = true; g.add(car);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.7, 13), trainWin);
      strip.position.set(9.5, 8.4, tz - c * 15); g.add(strip);
    }
  }
  // Warehouses toward the far end (the industrial yards).
  for (const [wx, wz] of [[-19, -520], [20, -580], [-21, -640]]) {
    const wh = new THREE.Mesh(new THREE.BoxGeometry(18, 6, 12), stdMat({ color: 0x7a7a74, roughness: 0.95 }));
    wh.position.set(wx, 3, wz); wh.castShadow = true; g.add(wh);
    const wr = new THREE.Mesh(new THREE.BoxGeometry(18.4, 0.3, 12.4), stdMat({ color: 0x5a5a54, roughness: 0.95 }));
    wr.position.set(wx, 6.15, wz); g.add(wr);
    const whCornice = new THREE.Mesh(new THREE.BoxGeometry(18.6, 0.25, 12.6), facadeCorniceMat);
    whCornice.position.set(wx, 6.35, wz); whCornice.userData.facadePart = 'cornice'; g.add(whCornice);
    const whFaceX = wx + (wx < 0 ? 9 : -9);
    const whDoor = new THREE.Mesh(new THREE.BoxGeometry(0.15, 3.4, 4.5), stdMat({ color: 0x4a4a48, roughness: 0.9 }));
    whDoor.position.set(whFaceX, 1.7, wz); whDoor.userData.facadePart = 'shopfrontDoor'; g.add(whDoor);
  }
}
// Brooklyn: attached brownstone rows with stoops and cornices - a
// narrower, house-lined street. Facade textures carry the windows,
// so each house is a handful of boxes.
function buildBrooklynDrive(g) {
  const brownMats = ['#6a4a3a', '#7a5240', '#5a3a2e'].map(base => {
    const tex = skyscraperFacadeTexture(base, 2, 4, 0.3);
    const m = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.4, roughness: 0.95 });
    travelWindowMats.push(m);
    return m;
  });
  const corniceMat = stdMat({ color: 0xd8cfc0, roughness: 0.9 });
  const doorMat = stdMat({ color: 0x2a2118, roughness: 0.7 });
  const roofMat = stdMat({ color: 0x3a3f44, roughness: 0.95 });
  for (let z = -8; z >= -706; z -= 6.5) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.08) continue; // the odd gap / side street
      const h = 11 + Math.random() * 2;
      const mat = brownMats[Math.floor(Math.random() * brownMats.length)];
      const hx = side * 11.2;
      const house = new THREE.Mesh(new THREE.BoxGeometry(5, h, 6.2), [mat, mat, roofMat, roofMat, mat, mat]);
      house.position.set(hx, h / 2, z); house.castShadow = true; g.add(house);
      const cor = new THREE.Mesh(new THREE.BoxGeometry(5.3, 0.35, 6.5), corniceMat);
      cor.position.set(hx, h + 0.1, z); g.add(cor);
      // A raised parapet on the roof front of every third house, so the
      // row of brownstones does not run one flat roofline.
      if ((Math.round(-z / 6.5) + (side > 0 ? 1 : 0)) % 3 === 0) {
        const parapet = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.6, 5.3), facadeCorniceMat);
        parapet.position.set(hx - side * 2.4, h + 0.4, z); parapet.userData.facadePart = 'parapet'; g.add(parapet);
      }
      // Stoop: three steps up to the front door, facing the road.
      const fx = hx - side * 2.5;
      for (let s = 0; s < 3; s++) {
        const step = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.18, 1.4), corniceMat);
        step.position.set(fx - side * (0.25 + s * 0.22), 0.12 + s * 0.18, z); g.add(step);
      }
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 1.0), doorMat);
      door.position.set(fx - side * 0.02, 1.6, z); g.add(door);
    }
  }
}
// The bridge approach: water on both sides of the Narrows, a
// guardrail, concrete barriers, the skyline across the water, and
// the two towers with their cables waiting at the far end.
function buildBridgeDrive(g) {
  const water = new THREE.Mesh(new THREE.PlaneGeometry(130, 740), stdMat({ color: 0x1a3a5a, roughness: 0.2, metalness: 0.35 }));
  water.rotation.x = -Math.PI / 2; water.position.set(72.5, -1.2, -360); g.add(water);
  const water2 = new THREE.Mesh(new THREE.PlaneGeometry(90, 740), stdMat({ color: 0x16324e, roughness: 0.2, metalness: 0.35 }));
  water2.rotation.x = -Math.PI / 2; water2.position.set(-58, -1.2, -360); g.add(water2);
  // Guardrail along the water side.
  const railMat = stdMat({ color: 0x8a949c, metalness: 0.8, roughness: 0.35 });
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 720), railMat);
  rail.position.set(8.4, 0.75, -360); g.add(rail);
  for (let z = -6; z >= -714; z -= 12) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.75, 0.12), railMat);
    post.position.set(8.4, 0.38, z); g.add(post);
  }
  // Concrete barriers on the land side.
  const conc = stdMat({ color: 0x9a9a94, roughness: 0.95 });
  for (let z = -16; z >= -700; z -= 24) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 5), conc);
    bar.position.set(-8.4, 0.4, z); bar.castShadow = true; g.add(bar);
  }
  // Skyline silhouettes across the water (west, far).
  const skyMat = new THREE.MeshStandardMaterial({ color: 0x141a22, emissive: 0xffc978, emissiveIntensity: 0.12, roughness: 0.9 });
  for (let i = 0; i < 14; i++) {
    const h = 14 + Math.random() * 22;
    const b = new THREE.Mesh(new THREE.BoxGeometry(8 + Math.random() * 6, h, 8), skyMat);
    b.position.set(-38 - Math.random() * 18, h / 2 - 1, -30 - i * 50);
    g.add(b);
  }
  // The two towers at the far end, with the main cables.
  const towerMat = stdMat({ color: 0x3a4046, roughness: 0.8, metalness: 0.3 });
  for (const tz of [-620, -690]) {
    for (const tx of [-8.4, 8.4]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(1.6, 34, 1.6), towerMat);
      leg.position.set(tx, 17, tz); leg.castShadow = true; g.add(leg);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(18.4, 1.6, 1.6), towerMat);
    beam.position.set(0, 33, tz); g.add(beam);
    const beam2 = new THREE.Mesh(new THREE.BoxGeometry(18.4, 1.2, 1.4), towerMat);
    beam2.position.set(0, 20, tz); g.add(beam2);
  }
  const cableMat = stdMat({ color: 0x22262a, metalness: 0.7, roughness: 0.5 });
  for (const cx of [-8.4, 8.4]) {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cx, 33, -620), new THREE.Vector3(cx, 12, -655), new THREE.Vector3(cx, 33, -690)
    ]);
    const cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.18, 6), cableMat);
    g.add(cable);
    const curve2 = new THREE.CatmullRomCurve3([
      new THREE.Vector3(cx, 33, -620), new THREE.Vector3(cx, 14, -540), new THREE.Vector3(cx, 6, -470)
    ]);
    const cable2 = new THREE.Mesh(new THREE.TubeGeometry(curve2, 24, 0.15, 6), cableMat);
    g.add(cable2);
  }
}
function buildTravelScene() {
  if (travelGroup) return travelGroup;
  travelGroup = new THREE.Group();
  travelGroup.visible = false;
  scene.add(travelGroup);
  travelPedObstacles = []; travelCrossers = [];
  // Area dressing groups (see DRIVE_AREAS): the road, traffic, parked
  // cars, trees and lamps below are shared by every drive; the city
  // road paint and each area's buildings live in their own group and
  // applyDriveArea shows only the destination's part of New York.
  const cityPaint = new THREE.Group(); cityPaint.name = 'driveCityPaint'; travelGroup.add(cityPaint);
  driveCityPaint = cityPaint;
  for (const ak of ['manhattan', 'upstate', 'queens', 'brooklyn', 'bridge']) {
    const ag = new THREE.Group(); ag.name = 'driveArea_' + ak; ag.visible = ak === 'manhattan';
    travelGroup.add(ag); driveAreaGroups[ak] = ag;
  }
  const manhattanGroup = driveAreaGroups.manhattan;
  // A long road running forward (-z). The camera drives along it. The
  // street looks like the photo: a GREEN TILED road (hexagonal tiles),
  // green bike lanes with bicycle symbols, "MAIN ST" painted on it,
  // parked cars on both sides, trees lining the street, shops with
  // awnings, and a white striped crosswalk.
  const roadTex = hexTileTexture();
  roadTex.repeat.set(3.33, 160);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(15, DRIVE_ROAD_LEN), new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.95 }));
  road.rotation.x = -Math.PI / 2; road.position.set(0, 0.02, -DRIVE_ROAD_LEN / 2); road.receiveShadow = true; travelGroup.add(road);
  for (let z = -4; z >= -DRIVE_ROAD_LEN + 4; z -= 8) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3), new THREE.MeshBasicMaterial({ color: 0xd8b13a }));
    dash.rotation.x = -Math.PI / 2; dash.position.set(0, 0.04, z); travelGroup.add(dash);
  }
  // White dashed lane dividers between the two lanes each way.
  for (let z = -8; z >= -DRIVE_ROAD_LEN + 4; z -= 8) {
    for (const x of [-3, 3]) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 3), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
      dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.04, z); travelGroup.add(dash);
    }
  }
  // Green bike lanes along both edges of the road, with bicycle symbols.
  // City road paint (lanes, symbols, MAIN ST, crosswalk) rides in the
  // cityPaint group: it belongs to the city streets, not the country
  // road or the bridge approach.
  const bikeTex = bikeSymbolTexture();
  for (const x of [-6.9, 6.9]) {
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(1.0, DRIVE_ROAD_LEN), stdMat({ color: 0x2e7a4a, roughness: 0.95 }));
    lane.rotation.x = -Math.PI / 2; lane.position.set(x, 0.04, -DRIVE_ROAD_LEN / 2); cityPaint.add(lane);
  }
  for (const x of [-6.9, 6.9]) for (let z = -30; z >= -700; z -= 60) {
    const sym = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: bikeTex, transparent: true, opacity: 0.85, depthWrite: false }));
    sym.rotation.x = -Math.PI / 2; sym.rotation.z = Math.PI / 2; sym.position.set(x, 0.05, z); cityPaint.add(sym);
  }
  // "MAIN ST" painted on the road, every so often.
  const mainTex = mainStTexture();
  for (const z of [-40, -140, -240, -340, -440, -540, -640]) {
    const t = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshBasicMaterial({ map: mainTex, transparent: true, opacity: 0.9, depthWrite: false }));
    t.rotation.x = -Math.PI / 2; t.rotation.z = Math.PI / 2; t.position.set(0, 0.05, z); cityPaint.add(t);
  }
  // A white striped crosswalk across the road.
  for (let i = 0; i < 12; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 8.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(-6.9 + i * 1.15, 0.05, -100); cityPaint.add(stripe);
  }
  // Parked cars along both curbs, trees lining the sidewalks. Parked
  // parallel to the curb, facing with their side's traffic (right side
  // faces -z, left side faces +z), at x +-7.6: clear of both driving
  // lanes (the right lane ends at x 5.4) and clear of the lamps at
  // x +-9.5, so the lanes stay open and nothing sits in the road.
  const parkCols = [0xc0392b, 0x2e6fb0, 0xd8d8d8, 0x3a3a3a, 0xc07a1a, 0x5a7a3a];
  // The walking player never stands in the travel scene (the drive
  // owns the camera while it shows), and no walking collider list
  // covers it, so these cars get no walking boxes: their boxes are
  // recorded here for the driving collision check instead (see
  // updateTravelDrive). Same shrunk sedan footprint as the trek cars,
  // x +-0.825 around +-7.6 and z +-2.1 around the slot: the inner face
  // sits at |x| 6.775, clear of the driving lane (|x| at most 6.0).
  travelParkedBoxes = [];
  for (let z = -24; z >= -700; z -= 28) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.4) continue;
      const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
      pc.position.set(side * 7.6, 0, z);
      pc.rotation.y = side > 0 ? Math.PI : 0;
      travelGroup.add(pc);
      travelParkedBoxes.push({ x0: side * 7.6 - 0.825, z0: z - 2.1, x1: side * 7.6 + 0.825, z1: z + 2.1 });
    }
  }
  for (let z = -18; z >= -700; z -= 24) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.3) continue;
      if (side === -1 && ((z <= -10 && z >= -300) || (z <= -360 && z >= -650))) continue; // left trees would stand inside the shop fronts
      const tree = makeStreetTree();
      tree.position.set(side * 9.5, 0, z); travelGroup.add(tree);
      travelPedObstacles.push({ minX: side * 9.5 - 0.55, maxX: side * 9.5 + 0.55, minZ: z - 0.55, maxZ: z + 0.55 });
    }
  }
  // Pedestrians on the sidewalks, walking along the street in both
  // directions, like the busy road in the reference video: a crowd the
  // whole length of the 720 m road, not a handful at the far end.
  // 30 walkers a side (one every ~24 m), small groups standing and
  // chatting on the sidewalks, and people crossing the road, so the
  // street the player drives through is always full. Counts are capped
  // here on purpose: every person is a rigged figure with its own
  // walk clip, and more than this would drag on the phone.
  const driveCrowd = makeCrowd({ count: 30, lane: { axis: 'z', fixed: 8.6, min: -710, max: 0, outward: 1 } });
  const driveCrowd2 = makeCrowd({ count: 30, lane: { axis: 'z', fixed: -8.6, min: -710, max: 0, outward: -1 } });
  for (const p of [...driveCrowd, ...driveCrowd2]) { travelGroup.add(p.group); travelPedestrians.push(p); }
  // Standing groups: two or three people chatting on the sidewalk,
  // facing the road, holding the Idle clip instead of marching.
  // Heading PI/2 lines the followers up along the sidewalk.
  for (const [gx, gz] of [[8.6, -60], [-8.6, -180], [8.6, -300], [-8.6, -420], [8.6, -540], [-8.6, -640]]) {
    const grp = makePedestrianGroup(2 + (Math.random() < 0.5 ? 1 : 0), { speed: 0, idle: true, heading: Math.PI / 2, lane: { axis: 'z', fixed: gx, min: -710, max: 0 }, x: gx, z: gz });
    for (const p of grp) { travelGroup.add(p.group); travelPedestrians.push(p); }
  }
  // Crossers: people walking across the road from one sidewalk to the
  // other, like the video, a few spread along the drive. They stay
  // between the parked cars (x -6.4..6.4) so they cross the driving
  // lanes, not through the parked cars.
  for (const cz of [-90, -210, -330, -450, -570, -670]) {
    const p = makePedestrian({ lane: { axis: 'x', fixed: cz, min: -6.4, max: 6.4 } });
    if (p) { travelGroup.add(p.group); travelPedestrians.push(p); travelCrossers.push(p); }
  }
  createChatterBubbles(travelGroup, travelChatterBubbles);
  // Buildings on both sides, scrolling past as the camera drives: varied
  // NYC skyscrapers, slab glass, setback, spired, tapered, brick with a
  // rooftop water tower, Art Deco crown, in blue glass, dark glass,
  // brick, pale stone and white, with lit windows. The window glow is
  // turned up at dusk/night and down in daylight by setTimeOfDay (the
  // palette materials are kept in travelWindowMats). Towers are placed
  // so their street-side face stays clear of the trees and sidewalks.
  const drivePalette = skyFacadePalette(0.4, true);
  // Landmark z positions, by side: no tower is placed on top of the gas
  // stations, the hospital tower, the police station or Zama HQ.
  const landmarkZ = { '-1': [-90, -320, -560], '1': [-150, -200, -450] };
  for (let z = -10; z >= -710; z -= 14) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.25) continue; // gaps so the street breathes
      if (landmarkZ[String(side)].some(lz => Math.abs(z - lz) < 12)) continue;
      if (side === -1 && ((z <= -10 && z >= -300) || (z <= -360 && z >= -650))) continue; // shop rows line the left side here
      const pick = pickSkyscraper(drivePalette, 0);
      const bx = side * (10.5 + pick.w / 2 + Math.random() * 4);
      const bz = z + (Math.random() * 4 - 2);
      pick.group.position.set(bx, 0, bz);
      manhattanGroup.add(pick.group);
      // A shop awning on the ground floor of the lower buildings, facing
      // the road, so the street reads as shops, not blank towers. The
      // awning sits on the road face (not 4 m in from the centre, where
      // it would hide inside a wide tower), with a real shopfront under
      // it: framed glass and a door on the road face.
      if (pick.h < 14 && Math.random() < 0.6) {
        const awn = makeShopAwning([0xc0392b, 0x2e6fb0, 0x2e7a4a, 0xc07a1a][Math.floor(Math.random() * 4)], null);
        awn.position.set(bx - side * (pick.w / 2), 0, bz);
        awn.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        manhattanGroup.add(awn);
        const front = makeRoadShopfront(4.4);
        front.position.set(bx - side * (pick.w / 2), 0, bz);
        front.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        manhattanGroup.add(front);
      }
    }
    // Street lights: a real cobra-head lamp every 42 m, alternating
    // sides, so the road is lit like a real street and not lined solid
    // with poles. The lamps follow the time of day (off in daylight).
    if (Math.round(-z / 14) % 3 === 0) {
      const side = (Math.floor(Math.round(-z / 14) / 3) % 2 === 0) ? 1 : -1;
      const lamp = makeStreetLight(side > 0 ? -Math.PI / 2 : Math.PI / 2, 0.06);
      lamp.group.position.set(side * 9.5, 0, z); travelGroup.add(lamp.group);
      travelPedObstacles.push({ minX: side * 9.5 - 0.45, maxX: side * 9.5 + 0.45, minZ: z - 0.45, maxZ: z + 0.45 });
    }
  }
  // Lively again after the widening: the same dressing counts were
  // spread over a much wider road, so the street read as empty. Fill
  // the wider sidewalks back in: a second row of parked cars in the
  // gaps of the first, more trees, lamps every 21 m instead of 42 m,
  // benches, bins and hydrants along the sidewalks, and a second
  // crosswalk. Nothing touches the driving lanes, the bike lanes or
  // the pedestrian lanes.
  // Parked cars, second row: offset half a slot from the first row, so
  // the curb reads as a real parked line, not one car every 47 m.
  for (let z = -10; z >= -700; z -= 28) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.5) continue;
      const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
      pc.position.set(side * 7.6, 0, z);
      pc.rotation.y = side > 0 ? Math.PI : 0;
      travelGroup.add(pc);
      travelParkedBoxes.push({ x0: side * 7.6 - 0.825, z0: z - 2.1, x1: side * 7.6 + 0.825, z1: z + 2.1 });
    }
  }
  // Trees, second row on the right sidewalk midway between the first
  // row's trees, and trees in the left sidewalk gaps between the shop
  // rows (the left side had almost no trees for 600 m). A tree never
  // lands on a lamp: lamp z are multiples of 42, so any z within 1 m
  // of one is skipped.
  const lampZ = z => { const m = ((z % 42) + 42) % 42; return m < 2 || m > 40; };
  for (let z = -30; z >= -690; z -= 24) {
    if (lampZ(z)) continue;
    if (Math.random() < 0.3) continue;
    const tree = makeStreetTree();
    tree.position.set(9.5, 0, z); travelGroup.add(tree);
    travelPedObstacles.push({ minX: 9.5 - 0.55, maxX: 9.5 + 0.55, minZ: z - 0.55, maxZ: z + 0.55 });
  }
  for (const z of [-312, -324, -348, -660, -684]) {
    if (Math.random() < 0.2) continue;
    const tree = makeStreetTree();
    tree.position.set(-9.5, 0, z); travelGroup.add(tree);
    travelPedObstacles.push({ minX: -9.5 - 0.55, maxX: -9.5 + 0.55, minZ: z - 0.55, maxZ: z + 0.55 });
  }
  // Lamps, second set: offset 21 m from the first set, so a lamp
  // stands every 21 m instead of every 42 m and the long road reads
  // as lit at dusk and night.
  for (let z = -21; z >= -672; z -= 42) {
    const side = (Math.floor(Math.round(-z / 42)) % 2 === 0) ? -1 : 1;
    const lamp = makeStreetLight(side > 0 ? -Math.PI / 2 : Math.PI / 2, 0.06);
    lamp.group.position.set(side * 9.5, 0, z); travelGroup.add(lamp.group);
    travelPedObstacles.push({ minX: side * 9.5 - 0.45, maxX: side * 9.5 + 0.45, minZ: z - 0.45, maxZ: z + 0.45 });
  }
  // Street furniture on the sidewalks: benches and bins at the tree
  // line, hydrants at the curb, so the long sidewalks read as lived
  // in. All sit behind the pedestrian lane (x 8.6) and clear of the
  // trees and lamps above.
  for (const [fz, side] of [[-60, 1], [-180, -1], [-300, 1], [-430, -1], [-540, 1], [-660, -1]]) {
    const bench = makeStreetBench();
    bench.position.set(side * 9.9, 0, fz); travelGroup.add(bench);
    travelPedObstacles.push({ minX: side * 9.9 - 0.6, maxX: side * 9.9 + 0.6, minZ: fz - 1.2, maxZ: fz + 1.2 });
    const bin = makeStreetBin();
    bin.position.set(-side * 9.9, 0, fz); travelGroup.add(bin);
    travelPedObstacles.push({ minX: -side * 9.9 - 0.65, maxX: -side * 9.9 + 0.65, minZ: fz - 0.65, maxZ: fz + 0.65 });
  }
  for (const [hz, side] of [[-100, 1], [-270, -1], [-510, 1], [-636, -1]]) {
    const hyd = makeStreetHydrant();
    hyd.position.set(side * 9.2, 0, hz); travelGroup.add(hyd);
    travelPedObstacles.push({ minX: side * 9.2 - 0.45, maxX: side * 9.2 + 0.45, minZ: hz - 0.45, maxZ: hz + 0.45 });
  }
  // A second crosswalk halfway down the road, so the long drive has
  // more than one crossing.
  for (let i = 0; i < 12; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 8.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(-6.9 + i * 1.15, 0.05, -400); cityPaint.add(stripe);
  }
  // Market Street shop rows on the left side of the drive: row 1 from
  // the start of the drive, row 2 further along past the 3-mile mark
  // (z -360 is roughly 3 miles into a typical 6-8 mile drive, since the
  // 720 m road stands in for the whole trip).
  makeMarketShopRow(-10, -300, drivePalette, 0, manhattanGroup);
  makeMarketShopRow(-360, -650, drivePalette, 2, manhattanGroup);
  // Landmark on the drive: a tall white hospital tower with a rounded
  // corner and rows of windows, like the photo, plus a lower white wing.
  // It stands out from the other buildings so the city reads as the photo.
  const towerMat = whiteFacadeMat(6, 14, 0.4);
  travelWindowMats.push(towerMat);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(10, 22, 6), towerMat);
  tower.position.set(16, 11, -150); tower.castShadow = true; manhattanGroup.add(tower);
  const towerCorner = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 22, 20), stdMat({ color: 0xf4f6f8, roughness: 0.85 }));
  towerCorner.position.set(11, 11, -147); towerCorner.castShadow = true; manhattanGroup.add(towerCorner);
  const wingMat = whiteFacadeMat(8, 3, 0.4);
  travelWindowMats.push(wingMat);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 5), wingMat);
  wing.position.set(18, 2.5, -141); wing.castShadow = true; manhattanGroup.add(wing);
  // The city pieces the player asked for: a gas station and a police
  // station, so the drive passes a real city, not just towers.
  // Gas station (west side, z = -90): a low white kiosk, a canopy on
  // pillars, pumps, and a GAS sign.
  const gasKiosk = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 4), whiteFacadeMat(3, 1, 0.3));
  gasKiosk.position.set(-19, 1.5, -90); manhattanGroup.add(gasKiosk);
  const gasCanopy = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 7), stdMat({ color: 0xc0392b, roughness: 0.7 }));
  gasCanopy.position.set(-19, 4.2, -96); manhattanGroup.add(gasCanopy);
  for (const [px, pz] of [[-21, -95], [-17, -95]]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.2, 8), stdMat({ color: 0xd8d8d8, metalness: 0.6, roughness: 0.4 }));
    pillar.position.set(px, 2.1, pz); manhattanGroup.add(pillar);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.5), stdMat({ color: 0xd8d8d8, roughness: 0.5 }));
    pump.position.set(px, 0.6, pz + 1.5); manhattanGroup.add(pump);
  }
  // GAS as a real board on the kiosk's road-facing wall, not floating text.
  const gasBoard = makeWallBoard('GAS', '', 3.0, 1.0); gasBoard.name = 'wallBoard_GAS';
  gasBoard.rotation.y = Math.PI / 2; gasBoard.position.set(-16.44, 1.8, -90); manhattanGroup.add(gasBoard);
  // Police station (east side, z = -200): a proper NYPD precinct, not a
  // plain block - a pale stone building on a dark base, an entrance
  // portico with columns and steps, glass double doors, a blue stripe, a
  // US flag on a pole, a POLICE sign, a small plaza, two police cars, and
  // officers on duty at the door.
  const policeBase = new THREE.Mesh(new THREE.BoxGeometry(11, 1, 7), stdMat({ color: 0x5a5a58, roughness: 0.9 }));
  policeBase.position.set(18, 0.5, -200); policeBase.castShadow = true; manhattanGroup.add(policeBase);
  const policeMat = whiteFacadeMat(6, 3, 0.4);
  travelWindowMats.push(policeMat);
  const policeB = new THREE.Mesh(new THREE.BoxGeometry(10, 6.5, 6), policeMat);
  policeB.position.set(18, 4.25, -200); policeB.castShadow = true; manhattanGroup.add(policeB);
  const policeStripe = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.5, 6.2), stdMat({ color: 0x1a3a6a, roughness: 0.7 }));
  policeStripe.position.set(18, 6.9, -200); manhattanGroup.add(policeStripe);
  const policeParapet = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.4, 6.4), stdMat({ color: 0x8a8a86, roughness: 0.9 }));
  policeParapet.position.set(18, 7.7, -200); manhattanGroup.add(policeParapet);
  // Entrance portico: two columns, a canopy, steps, glass double doors.
  for (const cx of [16.6, 19.4]) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 3, 12), stdMat({ color: 0xe8e2d4, roughness: 0.8 }));
    col.position.set(cx, 2.5, -196.6); col.castShadow = true; manhattanGroup.add(col);
  }
  const policeCanopy = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.25, 2), stdMat({ color: 0x1a3a6a, roughness: 0.7 }));
  policeCanopy.position.set(18, 4.1, -196.6); manhattanGroup.add(policeCanopy);
  for (let s = 0; s < 3; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(4.4 - s * 0.4, 0.18, 1.6 - s * 0.3), stdMat({ color: 0x9a9a96, roughness: 0.9 }));
    step.position.set(18, 0.09 + s * 0.18, -195.6 + s * 0.25); manhattanGroup.add(step);
  }
  for (const dx of [-0.45, 0.45]) {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.2, 0.1), new THREE.MeshStandardMaterial({ color: 0x2a4a6a, roughness: 0.2, metalness: 0.4 }));
    door.position.set(18 + dx, 2.1, -196.9); manhattanGroup.add(door);
  }
  // POLICE as a real board on the station's south wall, above the
  // portico and under the blue stripe, not floating text.
  const policeBoard = makeWallBoard('POLICE', '', 4.5, 1.2); policeBoard.name = 'wallBoard_POLICE';
  policeBoard.position.set(18, 5.5, -196.94); manhattanGroup.add(policeBoard);
  // US flag on a pole in front of the station.
  const policeFlagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 8, 8), stdMat({ color: 0x8a8a86, metalness: 0.7, roughness: 0.4 }));
  policeFlagPole.position.set(14, 4, -196); manhattanGroup.add(policeFlagPole);
  const policeFlag = makeUSFlag(); policeFlag.position.set(14, 7.3, -196); manhattanGroup.add(policeFlag);
  // Plaza: a bench and a planter in front of the station.
  const policeBench = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.45, 0.6), stdMat({ color: 0x6b4226, roughness: 0.85 }));
  policeBench.position.set(14, 0.45, -202); manhattanGroup.add(policeBench);
  const policePlanter = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.4, 0.6, 10), stdMat({ color: 0x5a5a58, roughness: 0.9 }));
  policePlanter.position.set(22, 0.3, -196); manhattanGroup.add(policePlanter);
  const policeShrub = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), stdMat({ color: 0x2e7a4a, roughness: 0.95 }));
  policeShrub.position.set(22, 0.85, -196); manhattanGroup.add(policeShrub);
  // Two police cars parked in front, with blue light bars.
  for (const pz of [-196, -203]) {
    const pc = makeStreetCar(0xf2f2f2);
    pc.position.set(11, 0, pz); pc.rotation.y = Math.PI / 2; manhattanGroup.add(pc);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.15, 0.2), new THREE.MeshBasicMaterial({ color: 0x2a6ab0 }));
    bar.position.set(11, 1.3, pz); manhattanGroup.add(bar);
  }
  // Officers on duty: two standing guard at the entrance, one by a
  // police car. They face the road (west).
  for (const [ox, oz] of [[16.4, -196.2], [19.6, -196.2], [12.8, -199.5]]) {
    const off = makeOfficer('police', { x: ox, z: oz, speed: 0 });
    if (off) { off.group.position.set(ox, 0, oz); off.group.rotation.y = off.rigged ? Math.PI / 2 : -Math.PI / 2; manhattanGroup.add(off.group); }
  }
  // Navy Barracks (west side, z = -320): a US Naval barracks in the
  // Brooklyn Navy Yard style - a long olive barracks block, a fenced
  // yard with a gate, a guard tower, a US flag, a military truck,
  // crates, and sailors on duty at the gate.
  const barracksMat = stdMat({ color: 0x5a5a3a, roughness: 0.9 });
  const barracks = new THREE.Mesh(new THREE.BoxGeometry(14, 5, 6), barracksMat);
  barracks.position.set(-16, 2.5, -320); barracks.castShadow = true; manhattanGroup.add(barracks);
  const barracksRoof = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.3, 6.4), stdMat({ color: 0x3a3a30, roughness: 0.9 }));
  barracksRoof.position.set(-16, 5.15, -320); manhattanGroup.add(barracksRoof);
  // Base plinth and cornice, the rebuilt facade standard: the plinth
  // grounds the block, the cornice caps it under the roof.
  const barracksPlinth = new THREE.Mesh(new THREE.BoxGeometry(14.2, 1.0, 6.2), facadeBaseMat);
  barracksPlinth.position.set(-16, 0.5, -320); manhattanGroup.add(barracksPlinth);
  const barracksCornice = new THREE.Mesh(new THREE.BoxGeometry(14.3, 0.3, 6.3), facadeCorniceMat);
  barracksCornice.position.set(-16, 5.0, -320); manhattanGroup.add(barracksCornice);
  // A row of framed windows on the front (road side) of the barracks:
  // pale trim proud of the wall, dark glass recessed behind it, a sill
  // under each, keeping the warm lit glow. The flat planes are gone.
  for (let i = 0; i < 6; i++) {
    const wx = -21.5 + i * 2.2;
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.3, 0.16), facadeTrimMat);
    trim.position.set(wx, 2.8, -316.92); trim.castShadow = true; manhattanGroup.add(trim);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1.1), new THREE.MeshStandardMaterial({ color: 0x2a3a4a, roughness: 0.3, metalness: 0.3, emissive: 0xffd166, emissiveIntensity: 0.15 }));
    win.position.set(wx, 2.8, -316.86); manhattanGroup.add(win);
    const sill = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.08, 0.18), facadeTrimMat);
    sill.position.set(wx, 2.2, -316.9); manhattanGroup.add(sill);
  }
  // NAVY BARRACKS as a real board on the barracks' south wall, above
  // the windows and under the roof, not floating text.
  const barracksBoard = makeWallBoard('NAVY BARRACKS', '', 6.0, 1.2); barracksBoard.name = 'wallBoard_NAVY_BARRACKS';
  barracksBoard.position.set(-16, 4.2, -316.94); manhattanGroup.add(barracksBoard);
  // Guard tower at the corner of the yard.
  for (const [lx, lz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 3.4, 8), stdMat({ color: 0x3a3a30, roughness: 0.9 }));
    leg.position.set(-10.5 + lx, 1.7, -314 + lz); manhattanGroup.add(leg);
  }
  const towerCab = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2, 2.2), stdMat({ color: 0x5a5a3a, roughness: 0.9 }));
  towerCab.position.set(-10.5, 4.4, -314); manhattanGroup.add(towerCab);
  const towerRoof = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.2, 2.6), stdMat({ color: 0x3a3a30, roughness: 0.9 }));
  towerRoof.position.set(-10.5, 5.5, -314); manhattanGroup.add(towerRoof);
  // Fenced yard in front of the barracks (road side), with a gate gap on
  // the north side at x -14 to -12.
  const fenceMat = stdMat({ color: 0x6a6a66, metalness: 0.6, roughness: 0.5 });
  const yardX0 = -22, yardX1 = -10, yardZ0 = -326, yardZ1 = -314;
  for (let x = yardX0; x <= yardX1; x += 2) {
    for (const z of [yardZ0, yardZ1]) {
      if (z === yardZ1 && x >= -14 && x <= -12) continue; // the gate gap
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), fenceMat);
      post.position.set(x, 0.8, z); manhattanGroup.add(post);
    }
  }
  for (const y of [0.6, 1.3]) {
    const railS = new THREE.Mesh(new THREE.BoxGeometry(yardX1 - yardX0, 0.06, 0.06), fenceMat);
    railS.position.set((yardX0 + yardX1) / 2, y, yardZ0); manhattanGroup.add(railS);
    const railN1 = new THREE.Mesh(new THREE.BoxGeometry(-14 - yardX0, 0.06, 0.06), fenceMat);
    railN1.position.set((yardX0 + -14) / 2, y, yardZ1); manhattanGroup.add(railN1);
    const railN2 = new THREE.Mesh(new THREE.BoxGeometry(yardX1 - -12, 0.06, 0.06), fenceMat);
    railN2.position.set((-12 + yardX1) / 2, y, yardZ1); manhattanGroup.add(railN2);
    for (const x of [yardX0, yardX1]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, yardZ1 - yardZ0), fenceMat);
      rail.position.set(x, y, (yardZ0 + yardZ1) / 2); manhattanGroup.add(rail);
    }
  }
  // US flag on a pole in the yard, a military truck, crates and a barrel.
  const navyFlagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 8, 8), stdMat({ color: 0x8a8a86, metalness: 0.7, roughness: 0.4 }));
  navyFlagPole.position.set(-20, 4, -316); manhattanGroup.add(navyFlagPole);
  const navyFlag = makeUSFlag(); navyFlag.position.set(-20, 7.3, -316); manhattanGroup.add(navyFlag);
  const truck = buildCar(0x4a4a2a, { type: 'van' });
  truck.position.set(-16, 0, -320); truck.rotation.y = Math.PI / 2; manhattanGroup.add(truck);
  for (const [cx, cz] of [[-12, -324], [-12.8, -324]]) {
    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), stdMat({ color: 0x8a6a3a, roughness: 0.95 }));
    crate.position.set(cx, 0.45, cz); manhattanGroup.add(crate);
  }
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.9, 12), stdMat({ color: 0x3a5a3a, metalness: 0.4, roughness: 0.6 }));
  barrel.position.set(-11, 0.45, -322); manhattanGroup.add(barrel);
  // Sailors on duty: two standing guard at the gate, facing the road (east).
  for (const [sx, sz] of [[-14, -314.5], [-12, -314.5]]) {
    const sal = makeOfficer('navy', { x: sx, z: sz, speed: 0 });
    if (sal) { sal.group.position.set(sx, 0, sz); sal.group.rotation.y = sal.rigged ? -Math.PI / 2 : Math.PI / 2; manhattanGroup.add(sal.group); }
  }
  // Traffic: 16 cars, a real mix like the city street (sedans, SUVs,
  // taxis, a van, a bus, a hatchback, a truck), spread along the whole
  // 720 m road, so the long drive never empties. Oncoming cars drive
  // +z in the left lanes (x -1.5 and -4.5); cars ahead drive -z in our
  // right lanes (x +1.5 and +4.5), so the player overtakes them instead
  // of meeting them head-on.
  const driveTrafficMix = [
    { type: 'sedan', col: 0xc0392b }, { type: 'suv', col: 0x2e6fb0 },
    { type: 'taxi', col: 0xf2c200 }, { type: 'sedan', col: 0xd8d8d8 },
    { type: 'van', col: 0x9aa5ad }, { type: 'hatchback', col: 0xc07a1a },
    { type: 'sedan', col: 0x3a3a3a }, { type: 'bus', col: 0x2e7a4a },
    { type: 'suv', col: 0x5a5a5a }, { type: 'taxi', col: 0xf2c200 },
    { type: 'sedan', col: 0x2a4a6a }, { type: 'truck', col: 0x8a2a22 },
    { type: 'hatchback', col: 0x222f45 }, { type: 'sedan', col: 0x1a1a1a },
    { type: 'van', col: 0xd8d8d8 }, { type: 'suv', col: 0xc0392b },
  ];
  for (let i = 0; i < driveTrafficMix.length; i++) {
    const oncoming = i % 2 === 0;
    const spec = driveTrafficMix[i];
    const car = buildCar(spec.col, { type: spec.type });
    car.position.set(oncoming ? (i % 4 === 0 ? -1.5 : -4.5) : (i % 4 === 1 ? 1.5 : 4.5), 0, -20 - i * 44 - Math.random() * 12);
    if (!oncoming) car.rotation.y = Math.PI;
    travelGroup.add(car);
    // Indicator lamps and signal state: a travel car signals before
    // it changes lanes and honks when the player is in its way.
    addCarIndicators(car);
    // Real half extents by type: the old fixed box understated a bus,
    // truck or van, so the player's car could enter its rear or flank
    // before the collision test noticed.
    const halfExt = { bus: [1.23, 3.8], truck: [1.0, 2.6], van: [1.0, 2.45], suv: [0.98, 2.3] }[spec.type] || [0.93, 2.2];
    travelCars.push({ group: car, speed: oncoming ? 14 : -4, oncoming, halfW: halfExt[0], halfL: halfExt[1], baseX: oncoming ? (i % 4 === 0 ? -1.5 : -4.5) : (i % 4 === 1 ? 1.5 : 4.5), signal: null, phase: null, phaseUntil: 0, driftFrom: 0, driftTo: 0, nextSignal: 2 + Math.random() * 4, honkAt: 0 });
  }
  // Zama HQ tower on the long drive (east side, z = -450): a tall dark
  // tower with a gold ZAMA sign, so the drive passes the Zama place on
  // the map. A second gas station further down (west side, z = -560).
  const zamaTowerMat = new THREE.MeshStandardMaterial({ color: 0x1a1d20, roughness: 0.4, metalness: 0.6 });
  const zamaTower = new THREE.Mesh(new THREE.BoxGeometry(9, 26, 8), zamaTowerMat);
  zamaTower.position.set(16, 13, -450); zamaTower.castShadow = true; manhattanGroup.add(zamaTower);
  // ZAMA as a real board high on the tower's south wall, not floating
  // text above the roof.
  const zamaBoard = makeWallBoard('ZAMA', '', 5.0, 1.4); zamaBoard.name = 'wallBoard_ZAMA';
  zamaBoard.position.set(16, 24, -445.94); manhattanGroup.add(zamaBoard);
  const gas2Kiosk = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 4), whiteFacadeMat(3, 1, 0.3));
  gas2Kiosk.position.set(-19, 1.5, -560); manhattanGroup.add(gas2Kiosk);
  const gas2Canopy = new THREE.Mesh(new THREE.BoxGeometry(9, 0.3, 7), stdMat({ color: 0x2e6fb0, roughness: 0.7 }));
  gas2Canopy.position.set(-19, 4.2, -566); manhattanGroup.add(gas2Canopy);
  for (const [px, pz] of [[-21, -565], [-17, -565]]) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 4.2, 8), stdMat({ color: 0xd8d8d8, metalness: 0.6, roughness: 0.4 }));
    pillar.position.set(px, 2.1, pz); manhattanGroup.add(pillar);
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.2, 0.5), stdMat({ color: 0xd8d8d8, roughness: 0.5 }));
    pump.position.set(px, 0.6, pz + 1.5); manhattanGroup.add(pump);
  }
  // GAS as a real board on the second kiosk's road-facing wall.
  const gas2Board = makeWallBoard('GAS', '', 3.0, 1.0); gas2Board.name = 'wallBoard_GAS2';
  gas2Board.rotation.y = Math.PI / 2; gas2Board.position.set(-16.44, 1.8, -560); manhattanGroup.add(gas2Board);
  // The other parts of New York, one dressing group each (only the
  // destination's group shows on any drive - see applyDriveArea).
  buildUpstateDrive(driveAreaGroups.upstate);
  buildQueensDrive(driveAreaGroups.queens);
  buildBrooklynDrive(driveAreaGroups.brooklyn);
  buildBridgeDrive(driveAreaGroups.bridge);
  // The area sign at the start of the road names the part of New
  // York this drive crosses (applyDriveArea sets its text per trip):
  // a real board on posts across the road, like a highway sign, not
  // floating text. driveAreaSign stays the board's face mesh, so the
  // texture swap in applyDriveArea keeps working.
  const areaBoardGroup = makePostBoard('MANHATTAN', '', 16, 2.4, 5.4);
  areaBoardGroup.position.set(0, 5.4, -30);
  driveAreaSign = areaBoardGroup.userData.face;
  driveAreaSign.name = 'driveAreaSign';
  driveAreaSign.userData.areaName = 'MANHATTAN';
  travelGroup.add(areaBoardGroup);
  // Object collision for the street crowd: the parked-car boxes (from
  // the driving list, inflated by a person width) plus the furniture
  // boxes collected above. Handed to every travel pedestrian, so nobody
  // walks through a parked car, a tree, a lamp, a bench, a bin or a
  // hydrant; anyone who spawned inside one is moved clear.
  for (const b of travelParkedBoxes) travelPedObstacles.push({ minX: b.x0 - 0.3, maxX: b.x1 + 0.3, minZ: b.z0 - 0.3, maxZ: b.z1 + 0.3 });
  attachObstacles(travelPedestrians, travelPedObstacles);
  // Resolve any spawn overlap at build time, before the first frame.
  separateCrowd(travelPedestrians);
  // Sync the window glow to the current time of day (the scene is built
  // lazily on the first drive, so the materials start at the build-time
  // value and need one sync).
  setTimeOfDay(currentTimeMode);
  return travelGroup;
}

// Draw the city map as a LIVE map of New York: real geography - the
// Hudson River on the west, Manhattan with its street grid, the East
// River, Brooklyn and Queens on Long Island, Staten Island, the
// Verrazzano Bridge across the Narrows, and upstate at the top. Every
// place sits at its real NYC spot, and the route is drawn like a
// navigation route (a solid line with a casing, bending through the
// streets), not a straight dashed line. Borough names are printed on
// the map. Morning and day are a light map, dusk and night are dark.
function drawTravelMap(canvas, fromKey, toKey) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  // The map follows the live New York clock like the rest of Act II:
  // a light map in the morning and the day, dark at dusk and night.
  const mode = currentTimeMode;
  const light = mode === 'day' || mode === 'morning';
  const water = light ? '#a9c8de' : mode === 'dusk' ? '#2c3247' : '#16222e';
  const land = light ? '#e9e6da' : mode === 'dusk' ? '#3a3f4a' : '#232d33';
  const land2 = light ? '#dfe4d2' : mode === 'dusk' ? '#333845' : '#1e282e';
  const streetCol = light ? '#ffffff' : mode === 'dusk' ? '#4a5060' : '#2e3a42';
  const textCol = light ? '#20242a' : '#e8eef2';
  const subCol = light ? '#5a6a75' : '#8a97a3';
  const faintCol = light ? '#7a8a96' : '#5a6a75';
  // Water base.
  ctx.fillStyle = water; ctx.fillRect(0, 0, W, H);
  function landPoly(points, fill) {
    ctx.fillStyle = fill || land;
    ctx.beginPath();
    ctx.moveTo(points[0][0] * W, points[0][1] * H);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0] * W, points[i][1] * H);
    ctx.closePath(); ctx.fill();
  }
  // New Jersey (west bank), leaving the Hudson River open beside Manhattan.
  landPoly([[0, 0.16], [0.24, 0.18], [0.33, 0.30], [0.34, 0.55], [0.30, 0.78], [0, 0.80]], land2);
  // Upstate and the Bronx (top).
  landPoly([[0, 0], [1, 0], [1, 0.10], [0.62, 0.14], [0.40, 0.12], [0.24, 0.14], [0, 0.12]], land);
  // Manhattan: a long narrow island, slightly tilted.
  landPoly([[0.42, 0.13], [0.47, 0.12], [0.50, 0.28], [0.53, 0.45], [0.56, 0.62], [0.55, 0.78], [0.51, 0.80], [0.49, 0.62], [0.46, 0.45], [0.43, 0.28], [0.41, 0.16]], land);
  // Long Island: Brooklyn and Queens (right).
  landPoly([[0.60, 0.22], [1, 0.18], [1, 1], [0.66, 1], [0.60, 0.80], [0.58, 0.55], [0.58, 0.35]], land);
  // Staten Island (bottom left).
  landPoly([[0.10, 0.72], [0.30, 0.70], [0.34, 0.82], [0.30, 0.98], [0.12, 1], [0.06, 0.85]], land2);
  // Manhattan street grid: cross streets and two avenues along the island.
  const manW = y => 0.415 + (y - 0.13) * 0.13;
  const manE = y => 0.475 + (y - 0.13) * 0.12;
  ctx.strokeStyle = streetCol; ctx.lineWidth = 1;
  for (const y of [0.20, 0.30, 0.40, 0.50, 0.60, 0.70]) {
    ctx.beginPath(); ctx.moveTo(manW(y) * W, y * H); ctx.lineTo(manE(y) * W, y * H); ctx.stroke();
  }
  for (const f of [0.33, 0.66]) {
    ctx.beginPath();
    for (let y = 0.15; y <= 0.78; y += 0.09) {
      const x = (manW(y) + f * (manE(y) - manW(y))) * W;
      if (y === 0.15) ctx.moveTo(x, y * H); else ctx.lineTo(x, y * H);
    }
    ctx.stroke();
  }
  // Borough and river names, faint.
  ctx.fillStyle = faintCol; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'center';
  ctx.fillText('U P S T A T E', 0.5 * W, 0.05 * H);
  ctx.fillText('NEW JERSEY', 0.13 * W, 0.45 * H);
  ctx.fillText('QUEENS', 0.80 * W, 0.30 * H);
  ctx.fillText('BROOKLYN', 0.78 * W, 0.72 * H);
  ctx.fillText('LONG ISLAND', 0.88 * W, 0.55 * H);
  ctx.fillText('STATEN ISLAND', 0.20 * W, 0.86 * H);
  ctx.save(); ctx.translate(0.36 * W, 0.45 * H); ctx.rotate(-Math.PI / 2); ctx.fillText('HUDSON RIVER', 0, 0); ctx.restore();
  ctx.save(); ctx.translate(0.585 * W, 0.45 * H); ctx.rotate(-Math.PI / 2); ctx.fillText('EAST RIVER', 0, 0); ctx.restore();
  ctx.save(); ctx.translate(0.49 * W, 0.45 * H); ctx.rotate(Math.PI / 2 - 0.13); ctx.fillText('MANHATTAN', 0, 0); ctx.restore();
  // Verrazzano Bridge across the Narrows, Staten Island to Brooklyn.
  ctx.strokeStyle = light ? '#8a97a3' : '#5a6a75'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0.33 * W, 0.82 * H); ctx.lineTo(0.61 * W, 0.86 * H); ctx.stroke();
  ctx.strokeStyle = light ? '#5a6a75' : '#8a97a3'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0.40 * W, 0.825 * H); ctx.lineTo(0.40 * W, 0.845 * H); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0.53 * W, 0.845 * H); ctx.lineTo(0.53 * W, 0.865 * H); ctx.stroke();
  ctx.fillStyle = faintCol; ctx.font = '10px Arial'; ctx.textAlign = 'center';
  ctx.fillText('VERRAZZANO BRIDGE', 0.47 * W, 0.93 * H);
  // LIVE badge and compass.
  ctx.fillStyle = '#2e7a4a'; ctx.beginPath(); ctx.arc(14, 14, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = textCol; ctx.font = 'bold 11px Arial'; ctx.textAlign = 'left';
  ctx.fillText('LIVE', 24, 18);
  ctx.fillStyle = textCol; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'right';
  ctx.fillText('N', W - 12, 20);
  ctx.strokeStyle = textCol; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(W - 12, 24); ctx.lineTo(W - 12, 36); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W - 12, 24); ctx.lineTo(W - 16, 30); ctx.lineTo(W - 8, 30); ctx.closePath(); ctx.fill();
  const from = TRAVEL_PLACES[fromKey], to = toKey ? TRAVEL_PLACES[toKey] : null;
  // Route: a navigation route - solid line with a casing, bending
  // through the streets, with an arrowhead at the destination end.
  if (to) {
    const fx = from.x * W, fy = from.y * H, tx = to.x * W, ty = to.y * H;
    const mx = (fx + tx) / 2, my = (fy + ty) / 2;
    const dx = tx - fx, dy = ty - fy, len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(40, len * 0.18);
    const bx = mx - dy / len * bend, by = my + dx / len * bend;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.strokeStyle = light ? '#ffffff' : '#0d141b'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 3.5;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(bx, by); ctx.lineTo(tx, ty); ctx.stroke();
    const ang = Math.atan2(ty - by, tx - bx);
    ctx.fillStyle = '#ffd166';
    ctx.beginPath(); ctx.moveTo(tx, ty);
    ctx.lineTo(tx - Math.cos(ang - 0.4) * 12, ty - Math.sin(ang - 0.4) * 12);
    ctx.lineTo(tx - Math.cos(ang + 0.4) * 12, ty - Math.sin(ang + 0.4) * 12);
    ctx.closePath(); ctx.fill();
  }
  // All places, spread across the real city. Landmarks (Zama HQ and the
  // Court) are diamonds; the rest are circles. The description shows
  // only for the place you are at and the one you picked, so the labels
  // never pile up in Midtown.
  for (const [key, p] of Object.entries(TRAVEL_PLACES)) {
    const x = p.x * W, y = p.y * H;
    const isFrom = key === fromKey, isTo = key === toKey;
    const st = placeStatus(key);
    // The Filling Station gets its own marker: a bright orange dot with a
    // fuel-pump glyph and its full name always drawn. As one more small
    // grey dot labelled "Fuel" it could not be found on the map at all,
    // and a player low on fuel has to be able to spot it at a glance.
    const isFuel = key === 'fillingstation';
    const col = isTo ? '#ffd166' : isFrom ? '#2e6fb0' : isFuel ? '#ff8c42' : st === 'next' ? '#ffd166' : st === 'done' ? '#3a4a58' : st === 'locked' ? '#2a3540' : '#5a6a75';
    ctx.fillStyle = col;
    if (p.landmark) {
      const r = isTo ? 11 : 8;
      ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(x, y, isTo ? 10 : isFuel ? 9 : 7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.strokeStyle = isFuel && !isTo ? '#ffffff' : light ? '#ffffff' : '#0d141b'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, isTo ? 13 : isFuel ? 12 : 10, 0, Math.PI * 2); ctx.stroke();
    if (isFuel) {
      // Fuel-pump glyph on the dot: a white pump body with a dark window
      // and a hose on the side.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x - 4, y - 5, 6, 10);
      ctx.fillStyle = '#111111';
      ctx.fillRect(x - 3, y - 4, 4, 3);
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(x + 2, y - 4); ctx.quadraticCurveTo(x + 6, y - 2, x + 5, y + 3); ctx.stroke();
    }
    const flip = p.x > 0.72;
    ctx.fillStyle = isFuel && !isTo ? '#ff8c42' : textCol; ctx.font = 'bold 14px Arial'; ctx.textAlign = flip ? 'right' : 'left';
    ctx.fillText(isFuel ? p.name : p.short, flip ? x - 14 : x + 14, y + 5);
    if (isFrom || isTo) {
      ctx.fillStyle = subCol; ctx.font = '11px Arial';
      ctx.fillText(p.desc, flip ? x - 14 : x + 14, y + 20);
    }
  }
  // Pulsing ring on the destination.
  if (to) {
    const pr = 16 + Math.sin(Date.now() / 300) * 4;
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(to.x * W, to.y * H, pr, 0, Math.PI * 2); ctx.stroke();
  }
}
// Status of a place on the map: 'next' (the mission to do), 'done'
// (a finished mission), 'locked' (a future mission), 'here' (where the
// player is), 'open' (a store, home or visit - always driveable).
function placeStatus(key) {
  const p = TRAVEL_PLACES[key];
  if (!p) return 'open';
  if (key === currentPlaceKey) return 'here';
  if (p.type === 'mission') {
    if (pendingMission && pendingMission.key === key) return 'next';
    if (missionsDone[p.mission]) return 'done';
    if (p.mission > state.mission) return 'locked';
    // The current mission's place, but he is physically somewhere
    // else (he drove to a visit mid-mission): driving back must stay
    // possible, or the mission is unreachable. Physical presence is
    // the currentPlaceKey check above; this fallthrough used to say
    // 'here' and soft-locked the return drive.
    return 'open';
  }
  return 'open';
}
function placeDriveable(key) {
  const st = placeStatus(key);
  // A finished mission place stays driveable: parking continuity means
  // the journey continues from where the car is parked, and the player
  // can drive back to a done mission's yard to walk it (no restart,
  // no second payout - see arriveAt).
  return st === 'next' || st === 'open' || st === 'done';
}

// The bridge leg is a trek, not a drive: after Mission 2 the player
// walks on foot from the substation to the bridge through the busy
// street. No car for this leg, and no skip - it is a real walk.
function isTrekLeg(key) {
  return !!(pendingMission && pendingMission.key === key && key === 'bridge');
}
export function openCityMap(fromKey, preselectKey) {
  // No map during a drive, a home scene, or the on-foot trek: the
  // walk is the mission and cannot be skipped, and closing the map
  // mid-trek used to kill the trek (street hidden, guide gone).
  // No map during the drive-out either: the exit phase is atomic, he
  // drives out of the lot first and picks a destination before it.
  if (travelActive || trekActive || window.__lsHomeActive || lotExitActive || lotEntryActive) return;
  mapFromKey = fromKey || currentPlaceKey;
  if (preselectKey) mapSelectedKey = preselectKey;
  else if (!mapSelectedKey || !TRAVEL_PLACES[mapSelectedKey] || mapSelectedKey === mapFromKey) mapSelectedKey = pendingMission ? pendingMission.key : MISSION_PLACE[state.mission];
  if (!travelMapEl) {
    travelMapEl = document.createElement('div');
    travelMapEl.id = 'travelMap';
    travelMapEl.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(5,8,12,0.88);z-index:60;';
    travelMapEl.innerHTML = '<div style="width:min(640px,92vw);background:#101820;border:1px solid #2a3540;border-radius:12px;padding:18px 20px;color:#e8eef2;font-family:Arial,sans-serif;">'
      + '<div style="font-size:20px;font-weight:bold;letter-spacing:1px;">CITY MAP - New York</div>'
      + '<div id="travelRoute" style="color:#ffd166;margin:6px 0 10px;font-size:15px;"></div>'
      + '<canvas id="travelCanvas" width="600" height="340" style="width:100%;border-radius:8px;display:block;cursor:pointer;"></canvas>'
      + '<div id="travelHint" style="color:#9fb8c8;font-size:12px;margin-top:8px;">Live map of New York City - click a place, then Drive. Gold = your next mission. Orange = the Filling Station, refill your tank for 0.5 ZAMA. The bridge leg is a trek on foot - no car, walk the busy street. The wind tunnel lab is up in Morningside Heights, the symposium hall is in Astoria, and the NYC Court sits by Zama HQ in SoHo.</div>'
      + '<div style="display:flex;gap:10px;margin-top:14px;">'
      + '<button id="travelDriveBtn" type="button" style="flex:1;padding:12px;font-size:16px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:8px;cursor:pointer;"></button>'
      + '<button id="travelSkipBtn" type="button" style="padding:12px 18px;font-size:15px;background:#22303a;color:#e8eef2;border:1px solid #3a4a58;border-radius:8px;cursor:pointer;">Skip drive</button>'
      + '<button id="travelCloseBtn" type="button" style="padding:12px 18px;font-size:15px;background:#22303a;color:#e8eef2;border:1px solid #3a4a58;border-radius:8px;cursor:pointer;">Close</button>'
      + '</div></div>';
    document.body.appendChild(travelMapEl);
    document.getElementById('travelCanvas').addEventListener('click', (e) => {
      const cv = document.getElementById('travelCanvas');
      const rect = cv.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width * 600;
      const y = (e.clientY - rect.top) / rect.height * 340;
      let best = null, bestD = 34;
      for (const [key, p] of Object.entries(TRAVEL_PLACES)) {
        const d = Math.hypot(p.x * 600 - x, p.y * 340 - y);
        if (d < bestD) { bestD = d; best = key; }
      }
      if (best) { mapSelectedKey = best; refreshMapUI(); }
    });
    document.getElementById('travelDriveBtn').onclick = () => {
      if (!mapSelectedKey || !placeDriveable(mapSelectedKey)) return;
      const key = mapSelectedKey;
      travelMapEl.style.display = 'none';
      if (isTrekLeg(key)) startTrek(key, arriveAt(key));
      else {
        // The drive starts where the car is parked: at a mission lot
        // he is seated in the parked car first and drives out of the
        // lot himself, and only at the gate does the road drive take
        // over. The car never jumps straight onto the road. (At the
        // arrival lot he is already seated in the car - see
        // getInParkedCar.) The destination he picked is kept, and the
        // trip starts from where he actually is.
        const lotCar = departureLotCar();
        if (lotCar) {
          // He may be inside the valve room (Mission 1 ends there):
          // stepping out to the car leaves the room behind, and the
          // drive clears the flag anyway - clear it now so a get-out
          // during the exit cannot clamp him into the room's bounds.
          inValveRoom = false;
          // The lot is the current place's mission lot (a revisit to
          // a finished mission parks there), else the current
          // mission's lot - the same rule departureLotCar used.
          const depPlace = TRAVEL_PLACES[currentPlaceKey];
          const depMission = (depPlace && depPlace.type === 'mission') ? depPlace.mission : state.mission;
          const p = PARKING[depMission];
          const out = (p && p.driveSpawn) || { x: lotCar.position.x - 1.5, z: lotCar.position.z, yaw: 0 };
          seatPlayerInParkedCar(lotCar, out, null, { quiet: true });
          beginLotExitDrive(key, arriveAt(key));
        } else if (parkedSeatActive) {
          // Already seated at the arrival lot: drive out of the lot
          // himself, then the road.
          beginLotExitDrive(key, arriveAt(key));
        } else startTravelDrive(key, arriveAt(key));
      }
    };
    document.getElementById('travelSkipBtn').onclick = () => {
      if (!pendingMission) return;
      const key = pendingMission.key;
      travelMapEl.style.display = 'none';
      // Use the same arrival path as the Drive button (arriveAt), so the
      // scene switches to the destination just like a completed drive.
      // Then force the mission scene to match the mission state, so a
      // skip can never leave the old scene showing under the new mission.
      const arrive = arriveAt(key);
      arrive();
      restoreMissionScene();
    };
    document.getElementById('travelCloseBtn').onclick = () => { closeCityMap(); };
  }
  refreshMapUI();
  travelMapEl.style.display = 'flex';
}
function refreshMapUI() {
  const cv = document.getElementById('travelCanvas');
  if (!cv) return;
  drawTravelMap(cv, mapFromKey, mapSelectedKey);
  const from = TRAVEL_PLACES[mapFromKey];
  const sel = mapSelectedKey ? TRAVEL_PLACES[mapSelectedKey] : null;
  const routeEl = document.getElementById('travelRoute');
  const driveBtn = document.getElementById('travelDriveBtn');
  const skipBtn = document.getElementById('travelSkipBtn');
  if (!sel) {
    routeEl.textContent = 'You are at ' + from.name + '. Click a place on the map.';
    driveBtn.textContent = 'Drive ▸';
    driveBtn.disabled = true; driveBtn.style.opacity = '0.5';
  } else {
    const miles = getMiles(mapFromKey, mapSelectedKey);
    const st = placeStatus(mapSelectedKey);
    const note = st === 'next' ? ' - NEXT MISSION' : st === 'done' ? ' - already completed' : st === 'locked' ? ' - finish the current mission first' : st === 'here' ? ' - you are here' : '';
    const trekNote = isTrekLeg(mapSelectedKey) ? ' - TREK ON FOOT, no car: walk the busy street to the bridge' : '';
    routeEl.textContent = from.name + ' to ' + sel.name + ' - ' + miles + ' miles' + note + trekNote;
    if (isTrekLeg(mapSelectedKey)) {
      driveBtn.textContent = 'Trek to ' + sel.short + ' on foot ▸';
    } else {
      const car = getEquippedCarDef();
      driveBtn.textContent = 'Drive to ' + sel.short + ' in your ' + car.name + ' ▸';
    }
    const ok = placeDriveable(mapSelectedKey);
    driveBtn.disabled = !ok; driveBtn.style.opacity = ok ? '1' : '0.5';
  }
  if (skipBtn) {
    // No skip on a trek leg: the walk is the mission, it cannot be skipped.
    if (pendingMission && !isTrekLeg(pendingMission.key)) {
      skipBtn.style.display = '';
      skipBtn.textContent = 'Skip drive - go to ' + TRAVEL_PLACES[pendingMission.key].short + ' now';
    } else skipBtn.style.display = 'none';
  }
}
const LANDMARK_INFO = {
  zama: { title: 'Zama HQ - SoHo, Manhattan', body: 'The home of confidential computing. This is where the sealed choices in this game are encrypted - your Act I and Act III choices are locked on-chain with Zama FHE, and only you can reveal them. The NYC Court is right next door, one mile away.' },
  court: { title: 'NYC Court - Foley Square', body: 'This is where Act III takes you. The trial, the verdict, and the choice that decides the ending - right by Zama HQ, in the heart of lower Manhattan.' }
};
let landmarkEl = null;
function showLandmarkCard(key) {
  const info = LANDMARK_INFO[key] || { title: TRAVEL_PLACES[key].name, body: TRAVEL_PLACES[key].desc };
  if (!landmarkEl) {
    landmarkEl = document.createElement('div');
    landmarkEl.id = 'landmarkCard';
    landmarkEl.style.cssText = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(5,8,12,0.88);z-index:60;';
    document.body.appendChild(landmarkEl);
  }
  landmarkEl.innerHTML = '<div style="width:min(520px,92vw);background:#101820;border:1px solid #2a3540;border-radius:12px;padding:20px 22px;color:#e8eef2;font-family:Arial,sans-serif;">'
    + '<div style="font-size:20px;font-weight:bold;letter-spacing:1px;color:#ffd166;">' + info.title + '</div>'
    + '<div style="margin:12px 0 16px;font-size:15px;line-height:1.5;color:#c8d4dc;">' + info.body + '</div>'
    + '<button id="landmarkBackBtn" type="button" style="padding:12px 20px;font-size:15px;font-weight:bold;background:#ffd166;color:#111;border:none;border-radius:8px;cursor:pointer;">Back to map</button>'
    + '</div>';
  landmarkEl.style.display = 'flex';
  document.getElementById('landmarkBackBtn').onclick = () => {
    landmarkEl.style.display = 'none';
    // Back to the parked car first (or straight to the map after a
    // Skip, when there is no lot car).
    returnToParkedCar();
  };
}
// What happens when the drive arrives at a place.
function arriveAt(key) {
  const p = TRAVEL_PLACES[key];
  if (!p) return () => restoreMissionScene();
  if (p.landmark) {
    // Zama HQ and the NYC Court are landmarks on the live map: driving
    // there shows a card about the place, then back to the map. The
    // court is where Act III takes you; Zama HQ is where the sealed
    // choices in this game are encrypted. A drive arrival parks in front
    // of the landmark first; the card shows after he steps out of the
    // car. A Skip goes straight to the card, as before.
    const cb = () => {
      currentPlaceKey = key; parkedPlaceKey = key;
      if (arrivedByDrive) { arrivedByDrive = false; showArrivalBeat(p.name, () => showLandmarkCard(key), key); }
      else showLandmarkCard(key);
    };
    // A drive arrival parks itself today; the drive-in replaces it:
    // when the road drive ends on its own miles, he drives in and
    // parks the car himself instead (see endTravelDrive). The tag
    // travels with the callback from the drive start to the drive end.
    cb.__lsDriveIn = 'lot';
    return cb;
  }
  if (p.type === 'mission') {
    if (pendingMission && pendingMission.key === key) {
      const fn = pendingMission.fn; pendingMission = null;
      const cb = () => { currentPlaceKey = key; parkedPlaceKey = key; fn(); };
      // A drive arrival parks itself today; the drive-in replaces it.
      cb.__lsDriveIn = 'mission';
      return cb;
    }
    if (missionsDone[p.mission]) {
      // Revisit a finished mission place: park in the mission's own
      // lot, step out beside the car and walk the yard. No briefing,
      // no objectives reset, no second payout - the mission stays
      // done (grantPayout is once-only anyway, and nothing here
      // re-arms an objective).
      const cb = () => {
        currentPlaceKey = key; parkedPlaceKey = key;
        inValveRoom = false;
        restoreMissionScene();
        parkPlayerCar(p.mission);
        if (!seatIfDrove(p.mission, null)) applyDriveSpawn(p.mission);
        toast(p.name + ' - mission complete. Walk the yard; your car is in the lot.');
      };
      // A drive arrival parks itself today; the drive-in replaces it.
      cb.__lsDriveIn = 'mission';
      return cb;
    }
    return () => restoreMissionScene();
  }
  if (p.type === 'store') {
    // A drive arrival parks in front of the shop first; the store opens
    // after he steps out of the car. A Skip goes straight to the store.
    // Closing the store returns him to his parked car (or, with no lot
    // car after a Skip, straight to the map, as before).
    const cb = () => {
      currentPlaceKey = key; parkedPlaceKey = key;
      if (arrivedByDrive) { arrivedByDrive = false; showArrivalBeat(p.name, () => openStore(p.tab, () => returnToParkedCar()), key); }
      else openStore(p.tab, () => returnToParkedCar());
    };
    // A drive arrival parks itself today; the drive-in replaces it.
    cb.__lsDriveIn = 'lot';
    return cb;
  }
  if (key === 'astoria') {
    // Real Astoria from OpenStreetMap: the road drive ends in the
    // shared lot, he parks the car himself, and the arrival swaps the
    // lot for the real neighbourhood. A Skip goes straight to the
    // streets, with no car. The generic visit branch below would try
    // to enter a home called 'astoria', which does not exist.
    const cb = () => {
      currentPlaceKey = key; parkedPlaceKey = key;
      showRealAstoria();
    };
    // A drive arrival parks itself today; the drive-in replaces it:
    // when the road drive ends on its own miles, he drives in and
    // parks the car himself instead (see endTravelDrive). The tag
    // travels with the callback from the drive start to the drive end.
    cb.__lsDriveIn = 'lot';
    return cb;
  }
  if (p.type === 'home' || p.type === 'visit') {
    // A drive arrival parks in front of the building first; the
    // interior loads after he steps out of the car. A Skip goes
    // straight inside, as before.
    const cb = () => {
      currentPlaceKey = key; parkedPlaceKey = key;
      const go = () => { if (window.__lsActManager && typeof window.__lsActManager.enterHome === 'function') window.__lsActManager.enterHome(p.kind, 'map'); };
      if (arrivedByDrive) { arrivedByDrive = false; showArrivalBeat(p.name, go, key); }
      else go();
    };
    // A drive arrival parks itself today; the drive-in replaces it.
    cb.__lsDriveIn = 'lot';
    return cb;
  }
  return () => restoreMissionScene();
}
// Show the real Astoria neighbourhood (OpenStreetMap proof of
// concept) and hide every other Act II scene. The car he just parked
// in the shared lot is adopted into Astoria at the kerb on 30th
// Avenue; a Skip arrival leaves the previous Astoria car where it
// stands, or none at all. He spawns on foot on 30th Avenue, the walk
// bounds are the real clip, and the lighting follows the live New
// York clock, like the rest of Act II.
// The Astoria car at the kerb is a real car on a real street: it
// blocks the player on foot, so he walks around it, not through it.
// The box follows the car's real yaw (1.02, diagonal to the street)
// and is removed when he drives out or the scene is restored, so it
// never outlives the car.
function setAstoriaCarBox(on) {
  if (on && !astoriaCarBox && astoriaCarSpot) {
    const b = carBoxAt(astoriaCarSpot.x, astoriaCarSpot.z, astoriaCarSpot.yaw);
    astoriaColliders.push(b);
    astoriaCarBox = b;
  } else if (!on && astoriaCarBox) {
    const i = astoriaColliders.indexOf(astoriaCarBox);
    if (i >= 0) astoriaColliders.splice(i, 1);
    astoriaCarBox = null;
  }
}
function showRealAstoria() {
  clearStaleOnFootBlockers();
  if (!astoriaGroup) {
    const built = buildAstoriaReal(scene);
    astoriaGroup = built.group;
    astoriaColliders = built.colliders;
    astoriaBounds = built.bounds;
    astoriaSpawn = built.spawn;
    astoriaCarSpot = built.carSpot;
    for (const m of built.windowMats) travelWindowMats.push(m);
    for (const l of (built.lamps || [])) { travelLamps.push(l); applyLampState(l, currentTimeMode); }
  }
  mission1.visible = false; mission2.visible = false; mission3.visible = false;
  if (travelGroup) travelGroup.visible = false;
  if (trekGroup) trekGroup.visible = false;
  if (arrivalGroup) arrivalGroup.visible = false;
  astoriaGroup.visible = true;
  astoriaActive = true;
  let car = null;
  if (lotEntryParkedCar && lotEntryParkedCar.car && !lotEntryParkedCar.mission) {
    car = lotEntryParkedCar.car;
    lotEntryParkedCar = null;
  } else if (arrivalCar) {
    car = arrivalCar;
  }
  if (car) {
    try { if (car.parent) car.parent.remove(car); } catch (e) { /* ignore */ }
    car.position.set(astoriaCarSpot.x, 0, astoriaCarSpot.z);
    car.rotation.y = astoriaCarSpot.yaw;
    astoriaGroup.add(car);
    arrivalCar = car;
    lotCarPlaceKey = 'astoria';
  }
  try { setAstoriaCarBox(!!car); } catch (e) { /* car box is best effort */ }
  camBounds = astoriaBounds;
  arrivedByDrive = false;
  try {
    camera.position.set(astoriaSpawn.x, 1.7, astoriaSpawn.z);
    state.yaw = astoriaSpawn.yaw; state.pitch = 0;
    setPlayerPos(astoriaSpawn.x, astoriaSpawn.z);
  } catch (e) { /* ignore */ }
  try { applyNewYorkClock(true); } catch (e) { /* clock is best effort */ }
  showMapButton();
  // The Get in button is a proximity offer, not an arrival flag: the
  // per-frame check shows it when he walks up to the car (3 m) and
  // keeps it hidden at the spawn, 9 m away.
  toast('Real Astoria, Queens - built from OpenStreetMap data. (c) OpenStreetMap contributors.');
}
// A mission just ended: the next mission is the destination, but the map
// is the hub - the player can drive to a store, a home or a visit first,
// then come back to the map and drive to the mission.
function beginTravel(fromKey, toKey, onArrive) {
  pendingMission = { key: toKey, fn: onArrive };
  openCityMap(fromKey, toKey);
}
function closeCityMap() {
  if (travelMapEl) travelMapEl.style.display = 'none';
  // At the parked car (the return beat): closing the map while seated
  // steps him back out beside the car; closing it while standing
  // beside the car puts the mission scene back, as before.
  if (atParkedLot) {
    if (parkedSeatActive) { getOutOfParkedCar(); return; }
    atParkedLot = false;
    hideGetInButton();
    hideArrivalBeat();
  }
  // Real Astoria is a place he walks around, not a transient lot:
  // closing the map there leaves him standing in Astoria.
  if (astoriaActive) return;
  restoreMissionScene();
}
function restoreMissionScene() {
  // Never restore over an active trek: the walk is the mission and
  // cannot be skipped, and restoring here hides the trek street and
  // its guide mid-walk (the disappearing arrow pill).
  if (trekActive) return;
  // The scene to show is the current PLACE's mission when the player
  // is standing at a mission place (a revisit to a finished mission
  // keeps its own yard up even though state.mission has moved on);
  // anywhere else it is the current mission's scene, as before.
  const place = TRAVEL_PLACES[currentPlaceKey];
  const sceneMission = (place && place.type === 'mission') ? place.mission : state.mission;
  mission1.visible = sceneMission === 1;
  mission2.visible = sceneMission === 2;
  mission3.visible = sceneMission === 3;
  if (travelGroup) travelGroup.visible = false;
  if (trekGroup) trekGroup.visible = false;
  if (astoriaGroup) astoriaGroup.visible = false;
  astoriaActive = false;
  try { setAstoriaCarBox(false); } catch (e) { /* car box is best effort */ }
  trekActive = false;
  hideDriveHood();
  hideActionBanner();
  hideTrekGuide();
  // If the camera is far outside the mission (after a drive or a trek),
  // put it back at the mission's default view; otherwise leave it.
  const v = inValveRoom ? VALVE_ROOM_BOUNDS : VIEWS[sceneMission];
  camBounds = v;
  if (camera.position.x < v.x[0] || camera.position.x > v.x[1] || camera.position.z < v.z[0] || camera.position.z > v.z[1]) resetView();
}
// The car hood at the bottom of the screen during a drive: a trapezoid in
// the equipped car's colour, with the car name on it, so the player sees
// which car he is driving.
let driveHoodEl = null;
function showDriveHood() {
  const car = getEquippedCarDef();
  if (!driveHoodEl) {
    driveHoodEl = document.createElement('div');
    driveHoodEl.id = 'driveHood';
    driveHoodEl.innerHTML = '<div class="hood-shape"></div><div class="hood-label"></div>';
    document.body.appendChild(driveHoodEl);
  }
  driveHoodEl.querySelector('.hood-shape').style.background = car.color;
  driveHoodEl.querySelector('.hood-label').textContent = car.name;
  driveHoodEl.style.display = 'block';
}
function hideDriveHood() { if (driveHoodEl) driveHoodEl.style.display = 'none'; }
// Cycle the driving camera through first view (seated eye point),
// second view (close behind the driver, character big in frame) and
// third view (wide chase), the same shared cycle as on foot.
function toggleDriveView(ev) {
  // During the drive-out the exit phase owns the view (same cycle).
  if (lotExitActive) { toggleLotExitView(ev); return; }
  // During the drive-in the entry phase owns the view (same cycle).
  if (lotEntryActive) { toggleLotEntryView(ev); return; }
  try { cycleCameraView(ev); } catch (e) { /* camera state is best effort */ }
  driveView = getDriveCameraView();
  const b = document.getElementById('driveViewBtn');
  if (b) b.textContent = 'View: ' + cameraViewLabel() + ' person (C)';
  // No hood overlay in either view: third person must show the
  // whole car and driver, and first person sees the real hood.
  hideDriveHood();
}
// On-screen drive controls: GAS and BRAKE pedals (hold), a View button,
// a Horn button (H), and a Skip button. The pedals sit bottom-right,
// pad on the left and the camera buttons.
// Gear indicator on the drive HUD: D driving forward, R only in
// deliberate reverse, N stopped. He reported the car reversing
// after entering the lane with no way to see the gear, so the gear
// is always on screen while driving, next to the pedals.
function driveGearLabel(speed, gear) {
  if (speed < -0.05 || (gear && gear.reversing && speed <= 0.05)) return 'R';
  if (speed > 0.05) return 'D';
  return 'N';
}
function updateDriveGearIndicator(speed, gear) {
  try {
    const el = document.getElementById('driveGearIndicator');
    if (!el) return;
    const label = driveGearLabel(speed, gear);
    if (el.textContent !== label) el.textContent = label;
    el.style.background = label === 'R' ? '#8a2a2a' : (label === 'D' ? '#2e7a4a' : '#3a4046');
  } catch (e) { /* indicator is best effort */ }
}
function showDriveControls() {
  if (!driveControlsEl) {
    driveControlsEl = document.createElement('div');
    driveControlsEl.id = 'driveControls';
    driveControlsEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:55;';
    driveControlsEl.innerHTML =
      '<button id="driveGasBtn" type="button" style="position:absolute;right:18px;bottom:170px;width:96px;height:96px;border-radius:50%;background:#2e7a4a;color:#fff;font-size:15px;font-weight:bold;border:3px solid #4a9a6a;pointer-events:auto;touch-action:none;">GAS</button>'
      + '<button id="driveBrakeBtn" type="button" style="position:absolute;right:132px;bottom:180px;width:80px;height:80px;border-radius:50%;background:#8a2a2a;color:#fff;font-size:14px;font-weight:bold;border:3px solid #b04a4a;pointer-events:auto;touch-action:none;">BRAKE</button>'
      + '<button id="driveViewBtn" type="button" style="position:absolute;right:18px;top:120px;padding:10px 14px;font-size:14px;font-weight:bold;background:#22303a;color:#e8eef2;border:1px solid #3a4a58;border-radius:8px;pointer-events:auto;">View: 3rd person (C)</button>'
      + '<button id="driveHornBtn" type="button" style="position:absolute;right:18px;top:176px;padding:10px 14px;font-size:14px;font-weight:bold;background:#22303a;color:#e8eef2;border:1px solid #3a4a58;border-radius:8px;pointer-events:auto;">Horn (H)</button>'
      + '<div id="driveGearIndicator" style="position:absolute;right:132px;bottom:282px;width:64px;height:64px;border-radius:12px;background:#3a4046;color:#fff;font-size:34px;font-weight:bold;border:3px solid #e8eef2;display:flex;align-items:center;justify-content:center;pointer-events:none;">N</div>'
      + '<button id="driveSkipBtn" type="button" style="position:absolute;right:18px;top:64px;padding:10px 14px;font-size:14px;background:#22303a;color:#e8eef2;border:1px solid #3a4a58;border-radius:8px;pointer-events:auto;">Skip drive</button>';
    document.body.appendChild(driveControlsEl);
    const hold = (el, on, off) => {
      el.addEventListener('pointerdown', (ev) => { ev.preventDefault(); on(); });
      el.addEventListener('pointerup', () => off());
      el.addEventListener('pointerleave', () => off());
      el.addEventListener('pointercancel', () => off());
    };
    // GAS and BRAKE are mutually exclusive, latest press wins: a
    // brake left stuck down can never fight or follow a GAS press.
    hold(document.getElementById('driveGasBtn'), () => { drivePedalGas = true; drivePedalBrake = false; driveGasPulseUntil = performance.now() + 700; }, () => { drivePedalGas = false; });
    hold(document.getElementById('driveBrakeBtn'), () => { drivePedalBrake = true; drivePedalGas = false; driveGasPulseUntil = 0; }, () => { drivePedalBrake = false; });
    wireDriveInputClear();
    document.getElementById('driveViewBtn').onclick = () => toggleDriveView();
    document.getElementById('driveHornBtn').onclick = () => { try { sfxHorn(1); } catch (e) { /* horn is decoration */ } };
    document.getElementById('driveSkipBtn').onclick = () => { if (lotEntryActive) finishLotEntryDrive(true); else if (lotExitActive) finishLotExitDrive({ skip: true }); else if (travelActive) endTravelDrive(true); };
  }
  driveControlsEl.style.display = 'block';
  const vb = document.getElementById('driveViewBtn');
  if (vb) vb.textContent = 'View: ' + cameraViewLabel() + ' person (C)';
}
function hideDriveControls() {
  if (driveControlsEl) driveControlsEl.style.display = 'none';
  drivePedalGas = false; drivePedalBrake = false;
}


// ---------- Lot driving collision ----------
// Driving in a lot (entry and exit) is real driving: the car stops
// at parked cars, people, pumps, posts and building faces instead
// of entering them. Boxes are collected fresh each frame from the
// scene the car is in, so moving people stay current. The car's own
// bay box is left out (he is driving out of it, or into it), and a
// fence or wall box that crosses the DRIVE OUT gate corridor is
// left out too, because the gate is the opening in it.
let lotExitParent = null, lotEntryParent = null;
// Continuous drive-out state: the road is built and placed beyond
// the gate before he drives out, so joining it is driving, not a
// scene cut. The lot stays visible behind him until he is well
// onto the road, then it is hidden out of sight.
let lotExitRoadPrepared = false;
let travelJoinGroups = [];
let travelJoinGateMesh = null;
let travelJoinHidden = [];
let travelJoinParkedBoxes = [];
function rectsOverlap(a, b) {
  return a.x0 < b.x1 - 0.01 && a.x1 > b.x0 + 0.01 && a.z0 < b.z1 - 0.01 && a.z1 > b.z0 + 0.01;
}
function rectOverlapArea(a, boxes) {
  let area = 0;
  for (const b of boxes) {
    const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0);
    if (ox > 0 && oz > 0) area += ox * oz;
  }
  return area;
}
function collectLotBoxes(parent, selfCar, gate) {
  const boxes = [];
  if (parent && parent.children) {
    for (const c of parent.children) {
      if (!c || c === selfCar || !c.userData || !c.userData.headPos) continue;
      boxes.push(carBoxAt(c.position.x, c.position.z, c.rotation.y));
    }
  }
  let statics = [];
  if (parent === mission1) statics = mission1Colliders.filter(b => (parkedLotBoxes[1] || []).indexOf(b) < 0);
  else if (parent === mission2) statics = mission2Colliders.filter(b => (parkedLotBoxes[2] || []).indexOf(b) < 0);
  else if (parent === mission3) statics = mission3Colliders.filter(b => (parkedLotBoxes[3] || []).indexOf(b) < 0);
  else if (astoriaActive && parent === astoriaGroup) statics = astoriaColliders.filter(b => b !== astoriaCarBox);
  else if (parent === arrivalGroup) {
    statics = [
      { x0: -11, z0: -13, x1: 11, z1: -6.8 },
      { x0: -2.35, z0: -4.25, x1: -1.65, z1: -3.75 },
      { x0: 1.65, z0: -4.25, x1: 2.35, z1: -3.75 },
      { x0: -5.15, z0: -6.65, x1: -4.85, z1: -6.35 },
      { x0: 4.85, z0: -6.65, x1: 5.15, z1: -6.35 },
      { x0: -5.15, z0: -2.65, x1: -4.85, z1: -2.35 },
      { x0: 4.85, z0: -2.65, x1: 5.15, z1: -2.35 },
      { x0: 4.2, z0: 0.2, x1: 4.8, z1: 0.8 },
      { x0: -4.9, z0: 0.1, x1: -4.1, z1: 0.9 }
    ];
  }
  for (const b of statics) {
    if (gate) {
      const crossesEdge = gate.dir === 1 ? (b.z0 < gate.edge + 3.2 && b.z1 > gate.edge - 0.5)
        : (b.z1 > gate.edge - 3.2 && b.z0 < gate.edge + 0.5);
      const inCorridor = b.x0 < gate.x + 1.35 && b.x1 > gate.x - 1.35;
      // Only a long boundary box (a fence or wall) is opened by the
      // gate; a small box in the corridor stays solid.
      if (crossesEdge && inCorridor && (b.x1 - b.x0) > 4) continue;
    }
    boxes.push(b);
  }
  try { for (const b of activePersonBoxes()) boxes.push(b); } catch (e) { /* people are best effort */ }
  return boxes;
}
// Move the car, sliding along whatever it meets: full move first,
// then each axis alone, then turning in place. A move that only
// reduces an overlap he started in is allowed, so a car parked
// tight against a box can always drive away from it.
function resolveLotMove(oldX, oldZ, oldYaw, newX, newZ, newYaw, boxes) {
  const clear = (x, z, yaw) => rectOverlapArea(carBoxAt(x, z, yaw), boxes) <= 0.001;
  if (clear(newX, newZ, newYaw)) return { x: newX, z: newZ, yaw: newYaw, hit: false };
  const oldRect = carBoxAt(oldX, oldZ, oldYaw);
  const oldArea = rectOverlapArea(oldRect, boxes);
  if (oldArea > 0.001) {
    // Escape only if the overlap with every single box stays the
    // same or shrinks: a total-area test let the car slip through a
    // person when a passing traffic car's overlap left the total.
    const newRect = carBoxAt(newX, newZ, newYaw);
    let escapes = true;
    for (const b of boxes) {
      if (rectOverlapArea(newRect, [b]) > rectOverlapArea(oldRect, [b]) + 0.001) { escapes = false; break; }
    }
    if (escapes) return { x: newX, z: newZ, yaw: newYaw, hit: true };
  }
  if (clear(newX, oldZ, newYaw)) return { x: newX, z: oldZ, yaw: newYaw, hit: true };
  if (clear(oldX, newZ, newYaw)) return { x: oldX, z: newZ, yaw: newYaw, hit: true };
  if (clear(oldX, oldZ, newYaw)) return { x: oldX, z: oldZ, yaw: newYaw, hit: true };
  return { x: oldX, z: oldZ, yaw: oldYaw, hit: true };
}

// Place the real road beyond the DRIVE OUT gate before the exit
// starts. The road runs in the direction the car faces (he either
// drives forward through the gate, or reverses out facing the road
// he will join), offset to the side of the place so it passes
// beside the building instead of through it. The driveway apron
// meets the road edge, so he drives out, steers into his lane and
// keeps going in the same car, with the same camera, speed and
// held keys. Nothing cuts or jumps at the gate.
function prepareJoinRoad(toKey, car, gate, dir, parent) {
  try {
    buildTravelScene();
    applyDriveArea(toKey);
    const host = parent || scene;
    host.updateMatrixWorld(true);
    car.updateWorldMatrix(true, false);
    const crossing = host.localToWorld(new THREE.Vector3(gate.x, 0, gate.z + dir * 2.3));
    // The road runs out through the gate, in the gate direction,
    // never in the direction the parked car happens to face. In
    // the lots the car parks facing the building with the gate
    // behind it and turns to face the gate before driving out;
    // placing the road by the parked facing put the road running
    // back into the lot, so at the lane join the car snapped 180
    // degrees and travelled in reverse (user 2026-12-13: "the car
    // rotates 180 and started reversing" after entering the lane).
    const forward = new THREE.Vector3(0, 0, dir).applyQuaternion(host.getWorldQuaternion(new THREE.Quaternion()));
    forward.y = 0;
    if (forward.lengthSq() < 0.01) forward.set(0, 0, dir);
    forward.normalize();
    // The gate crossing lands in the player's own lane, facing with
    // the traffic. The old offset put the car at road-local x -9,
    // off the road among the lamps and poles on the oncoming side,
    // easing only to the left edge: he drove against the traffic
    // flow with a pole in the camera (user screenshot 2026-12-13).
    const desiredLocalX = DRIVE_LANE_X;
    travelGroup.rotation.set(0, Math.atan2(-forward.x, -forward.z), 0);
    const localPoint = new THREE.Vector3(desiredLocalX, 0, 0).applyEuler(travelGroup.rotation);
    travelGroup.position.copy(crossing).sub(localPoint);
    travelGroup.visible = true;
    // Traffic and people start well down the road, never in the
    // joining lane at the gate.
    travelCars.forEach((c, i) => {
      c.signal = null; c.phase = null; c.phaseUntil = 0;
      c.nextSignal = 2 + Math.random() * 4; c.honkAt = 0;
      c.group.position.x = c.baseX;
      c.group.position.z = -42 - i * 40 - Math.random() * 8;
      updateCarSignal(c, 0);
    });
    for (const p of travelPedestrians) {
      if (p.z > -34) {
        p.z -= 52;
        if (p.group) p.group.position.z = p.z;
      }
    }
    // Parked cars near the join move down the road with their
    // collision boxes, so the lane he steers into is clear.
    travelJoinParkedBoxes = travelParkedBoxes.filter(b => b.z1 > -42);
    travelParkedBoxes = travelParkedBoxes.filter(b => b.z1 <= -42);
    for (const c of travelGroup.children) {
      if (c && c.userData && c.userData.headPos && c.position.z > -42) c.position.z -= 58;
    }
    // Roadside dressing beside the first stretch would stand inside
    // the lot or the building he is leaving. Hold it back until he
    // is well onto the road and it is behind him.
    travelJoinHidden = [];
    travelGroup.updateMatrixWorld(true);
    const hideNear = (obj) => {
      if (!obj || obj === travelGroup) return;
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      const lp = travelGroup.worldToLocal(wp.clone());
      if (obj.visible && lp.z > -52 && Math.abs(lp.x) > 8.3) {
        obj.visible = false;
        travelJoinHidden.push(obj);
        return;
      }
      for (const child of [...(obj.children || [])]) hideNear(child);
    };
    for (const child of [...travelGroup.children]) hideNear(child);
    lotExitRoadPrepared = true;
  } catch (e) {
    lotExitRoadPrepared = false;
    if (travelGroup) travelGroup.visible = false;
  }
}
function cancelPreparedJoinRoad() {
  lotExitRoadPrepared = false;
  for (const obj of travelJoinHidden) { try { obj.visible = true; } catch (e) { /* ignore */ } }
  travelJoinHidden = [];
  if (travelJoinParkedBoxes.length) {
    travelParkedBoxes = travelParkedBoxes.concat(travelJoinParkedBoxes);
    travelJoinParkedBoxes = [];
  }
  if (travelGroup && !travelActive) {
    travelGroup.visible = false;
    travelGroup.position.set(0, 0, 0);
    travelGroup.rotation.set(0, 0, 0);
  }
}
// Once he is well onto the road, the place he left is behind him:
// hide it, the gate and the held-back roadside dressing returns.
function finishJoinRoad() {
  if (!travelJoinGroups.length && !travelJoinGateMesh && !travelJoinHidden.length) return;
  for (const g of travelJoinGroups) { try { g.visible = false; } catch (e) { /* ignore */ } }
  travelJoinGroups = [];
  if (travelJoinGateMesh) {
    try { (travelJoinGateMesh.parent || scene).remove(travelJoinGateMesh); } catch (e) { /* ignore */ }
    travelJoinGateMesh = null;
  }
  for (const obj of travelJoinHidden) { try { obj.visible = true; } catch (e) { /* ignore */ } }
  travelJoinHidden = [];
  if (travelJoinParkedBoxes.length) {
    travelParkedBoxes = travelParkedBoxes.concat(travelJoinParkedBoxes);
    travelJoinParkedBoxes = [];
  }
  atParkedLot = false;
  astoriaActive = false;
  try { setAstoriaCarBox(false); } catch (e) { /* ignore */ }
}
// An on-foot scene must never inherit a drive, a parked seat, a
// climb or held keys from wherever he was before. Any one of those
// left set owns the frame or eats the keys, and the new scene
// reads as frozen: he stands still and WASD does nothing. Clear
// them all before he is put on his feet.
function clearStaleOnFootBlockers() {
  try { if (lotExitActive) endLotExitPhase(); } catch (e) { /* ignore */ }
  try { if (lotEntryActive) endLotEntryPhase(); } catch (e) { /* ignore */ }
  cancelPreparedJoinRoad();
  if (travelActive) {
    travelActive = false; window.__lsTravelActive = false;
    if (driveKeyHandler) { try { removeEventListener('keydown', driveKeyHandler); } catch (e) { /* ignore */ } driveKeyHandler = null; }
    if (driveKeyUpHandler) { try { removeEventListener('keyup', driveKeyUpHandler); } catch (e) { /* ignore */ } driveKeyUpHandler = null; }
    driveSpeed = 0;
  }
  if (travelGroup) travelGroup.visible = false;
  travelJoinGroups = [];
  if (travelJoinGateMesh) {
    try { (travelJoinGateMesh.parent || scene).remove(travelJoinGateMesh); } catch (e) { /* ignore */ }
    travelJoinGateMesh = null;
  }
  parkedSeatActive = false; parkedSeat = null;
  if (getOutCbTimer) { clearTimeout(getOutCbTimer); getOutCbTimer = null; }
  hideGetOutButton();
  hideGetInButton();
  atParkedLot = false;
  astoriaActive = false;
  try { setAstoriaCarBox(false); } catch (e) { /* ignore */ }
  inValveRoom = false;
  try {
    if (catwalkClimb) { dismissQTE(); catwalkClimb = null; }
    climbHolding = false; catwalkGroundY = 0; catwalkDownHeld = false;
    endClimbCamera(); hideCatwalkDownBtn();
  } catch (e) { /* climb state is best effort */ }
  for (const k in keys) keys[k] = false;
  suppressedKeys.clear();
  drivePedalGas = false; drivePedalBrake = false;
  lotExitKeys = {}; lotEntryKeys = {};
  try { document.getElementById('dialogue').classList.add('hidden'); } catch (e) { /* ignore */ }
  try {
    const briefing = document.getElementById('missionBriefing');
    if (briefing) briefing.style.display = 'none';
  } catch (e) { /* ignore */ }
  if (travelMapEl) travelMapEl.style.display = 'none';
  try { hideDriveControls(); } catch (e) { /* ignore */ }
  hideDriveHood();
  try {
    const driver = getAvatar();
    detachAvatar();
    setAvatarPose('stand');
    driver.scale.set(1, 1, 1);
    driver.rotation.set(0, 0, 0);
    driver.visible = true;
  } catch (e) { /* ignore */ }
}

// ---------- Driving out of the lot ----------
// Every drive starts from where the player actually is: picking a
// destination on the map never jumps the car straight onto the road.
// The player drives the car out of the place he is in himself (the
// arrival lot, a mission yard, or the station pull-off for the
// rental), and only when he reaches the green DRIVE OUT gate does
// the road drive take over. Bounds and gate live in the car's own
// (local) coordinates, so the station car (inside stationGroup, z
// +300) and the lot cars (at the scene root) share the same code.
// Gear rule for every drive context (lot exit, lot entry, road):
// GAS always drives the car forward, in the direction it faces, and
// never backward. BRAKE brings the car to a stop and holds it there;
// it does not roll straight into reverse. Reversing is deliberate:
// brake must be released after the stop and pressed again, or pressed
// fresh from a standstill (the reverse-out of a lot). A brake input
// stuck down (a lost keyup, a pedal release the page never saw) can
// therefore never turn a stop into a reverse, and pressing GAS
// cancels any reverse at once instead of rolling backward while the
// speed climbs back through zero.
function newDriveGear() { return { brakeDown: false, reversing: false, stopped: false }; }
function driveSpeedStep(speed, gas, brake, dt, maxF, maxR, creep, gear) {
  if (gas) {
    gear.reversing = false;
    gear.stopped = false;
    gear.brakeDown = !!brake; // a brake still held under GAS must be re-pressed to reverse later
    return Math.min(maxF, Math.max(0, speed) + 6 * dt);
  }
  if (brake) {
    if (speed > 0) {
      const next = Math.max(0, speed - 10 * dt);
      if (next === 0) { gear.reversing = false; gear.stopped = true; }
      gear.brakeDown = true; gear.pressAtStop = false; gear.brakeHold = 0;
      return next;
    }
    if (speed < 0 || gear.reversing) {
      gear.reversing = true;
      gear.stopped = false;
      gear.brakeDown = true;
      return Math.max(-maxR, speed - 6 * dt);
    }
    // Stopped: reverse is deliberate. A short BRAKE click at a
    // standstill is just a brake, never reverse gear: he clicks
    // BRAKE and GAS alternately, and a click that selected reverse
    // crept the rental backward before GAS cancelled it (user
    // 2026-12-13, "the motor is in reverse"). Holding BRAKE at a
    // stop for a beat selects reverse, so backing up still works
    // when he means it.
    if (!gear.brakeDown) { gear.brakeDown = true; gear.brakeHold = 0; gear.pressAtStop = true; }
    if (gear.pressAtStop) gear.brakeHold = (gear.brakeHold || 0) + dt;
    if (gear.pressAtStop && gear.brakeHold >= 0.35) {
      gear.reversing = true;
      gear.stopped = false;
      return Math.max(-maxR, -6 * dt);
    }
    gear.stopped = true;
    return 0;
    gear.stopped = true;
    return 0; // brake held through the stop: hold still, never reverse
  }
  gear.brakeDown = false; gear.brakeHold = 0; gear.pressAtStop = false;
  if (speed < 0) {
    const next = Math.min(0, speed + 4 * dt);
    if (next === 0) { gear.reversing = false; gear.stopped = true; }
    return next;
  }
  // Braked to a stop and released: stay stopped until GAS or a fresh
  // brake press. Without this latch the road creep would roll the
  // car forward again, and no fresh press could ever select reverse.
  if (gear.stopped) return 0;
  if (creep > 0) {
    if (speed > creep) return Math.max(creep, speed - 4 * dt);
    if (speed < creep) return Math.min(creep, speed + 4 * dt);
  } else if (speed > 0) return Math.max(0, speed - 4 * dt);
  return speed;
}
// A lost keyup or pedal release must not leave an input stuck down:
// losing focus clears every drive input, and releasing the pointer
// anywhere clears the pedals.
let driveInputClearWired = false;
function wireDriveInputClear() {
  if (driveInputClearWired) return;
  driveInputClearWired = true;
  const clearAll = () => {
    for (const k in driveKeys) driveKeys[k] = false;
    lotExitKeys = {}; lotEntryKeys = {};
    drivePedalGas = false; drivePedalBrake = false; driveGasPulseUntil = 0;
  };
  try { addEventListener('blur', clearAll); } catch (e) { /* ignore */ }
  try { document.addEventListener('visibilitychange', () => { if (document.hidden) clearAll(); }); } catch (e) { /* ignore */ }
  try { addEventListener('pointerup', () => { drivePedalGas = false; drivePedalBrake = false; }); } catch (e) { /* ignore */ }
  try { addEventListener('pointercancel', () => { drivePedalGas = false; drivePedalBrake = false; }); } catch (e) { /* ignore */ }
}
let lotExitActive = false, lotExitToKey = null, lotExitOnArrive = null;
let lotExitCar = null, lotExitSpeed = 0, lotExitYaw = 0, lotExitX = 0, lotExitZ = 0;
let lotExitBounds = null, lotExitGate = null, lotExitGateMesh = null, lotExitIsRental = false;
let lotExitView = 'chase';
let lotExitKeys = {};
let lotExitGear = newDriveGear();
let lotExitTurn = null; // { from, to, t, dur, banner } while the car turns to face the gate
let lotExitKeyHandler = null, lotExitKeyUpHandler = null;
const LOT_EXIT_MAX_SPEED = 6, LOT_EXIT_REVERSE_MAX = 3, LOT_EXIT_STEER = 1.6;
function beginLotExitDrive(toKey, onArrive, opts) {
  // No car to drive out in (a Skip arrival with no lot car): the road
  // drive starts as before. There is nothing to drive out of, so this
  // is the one case where the trip still begins on the road.
  if (!parkedSeatActive || !parkedSeat || !parkedSeat.car || lotExitActive || travelActive) {
    if (!travelActive) startTravelDrive(toKey, onArrive);
    return;
  }
  const o = opts || {};
  const car = parkedSeat.car;
  const startX = car.position.x, startZ = car.position.z;
  // Bounds in the car's own (local) coordinates: the walk bounds of
  // the place he is in, shrunk a metre so the car never clips the
  // building face, and widened to hold the car where it stands (the
  // bridge lot sits outside the narrow bridge walk bounds).
  let b;
  if (o.bounds) b = { x: [o.bounds.x[0], o.bounds.x[1]], z: [o.bounds.z[0], o.bounds.z[1]] };
  else {
    const cb = (camBounds && camBounds.x && camBounds.z) ? camBounds : { x: [startX - 8, startX + 8], z: [startZ - 8, startZ + 8] };
    b = { x: [cb.x[0] + 1, cb.x[1] - 1], z: [cb.z[0] + 1, cb.z[1] - 1] };
  }
  // The walk bounds do not always describe the place the car is in:
  // at the arrival lot, before Mission 1 starts, resetView leaves the
  // station view behind (z 294-314) while the lot car sits at z 2. A
  // gate at the far edge of that box would be hundreds of metres
  // away, so the car would never reach it. When the car stands well
  // outside the box, the box is stale for this scene: drive out of a
  // small box around the car instead, gate at its edge.
  const TOL = 3;
  if (startX < b.x[0] - TOL || startX > b.x[1] + TOL || startZ < b.z[0] - TOL || startZ > b.z[1] + TOL) {
    b = { x: [startX - 8, startX + 8], z: [startZ - 8, startZ + 8] };
  } else {
    b.x[0] = Math.min(b.x[0], startX - 2); b.x[1] = Math.max(b.x[1], startX + 2);
    b.z[0] = Math.min(b.z[0], startZ - 2); b.z[1] = Math.max(b.z[1], startZ + 2);
  }
  const dir = o.dir || 1; // 1: out through the south edge, -1: out through the north edge
  const edge = dir === 1 ? b.z[1] : b.z[0];
  const gate = o.gate || { x: startX, z: edge };
  lotExitToKey = toKey; lotExitOnArrive = onArrive;
  lotExitCar = car;
  lotExitParent = car.parent || scene;
  lotExitIsRental = !!o.isRental;
  lotExitBounds = b;
  lotExitGate = { x: gate.x, z: gate.z, dir: dir, edge: edge };
  lotExitX = startX; lotExitZ = startZ;
  lotExitYaw = car.rotation.y || 0;
  lotExitSpeed = 0; state.yaw = 0; state.pitch = 0; try { setThirdPerson(true); } catch (e) { /* camera state is best effort */ } lotExitView = getDriveCameraView();
  lotExitKeys = {};
  drivePedalGas = false; drivePedalBrake = false; driveGasPulseUntil = 0;
  lotExitGear = newDriveGear();
  closeCarDoors(car); // driving out starts with the door fully shut
  // The gate: two glowing posts and a DRIVE OUT board at the lot
  // edge, so the way out is visible from the driver's seat.
  try {
    const g = new THREE.Group();
    g.name = 'lotExitGate';
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2e7a4a, emissive: 0x2e7a4a, emissiveIntensity: 0.7, roughness: 0.6 });
    for (const px of [-1.6, 1.6]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 0.25), postMat);
      post.position.set(px, 1.6, 0); g.add(post);
    }
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('DRIVE OUT', '#1a2a44', '#ffd166', ''), transparent: true, depthWrite: false }));
    label.scale.set(4.8, 1.2, 1); label.position.set(0, 3.6, 0); g.add(label);
    // A road apron beyond the gate, so he drives out onto road
    // surface and through the posts, not into an invisible edge.
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 8), stdMat({ color: 0x33373b, roughness: 1 }));
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(0, 0.02, dir * 4);
    apron.receiveShadow = true;
    g.add(apron);
    for (let i = 0; i < 3; i++) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 1.1), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(0, 0.035, dir * (1.6 + i * 2.2));
      g.add(dash);
    }
    g.position.set(gate.x, 0, gate.z);
    const parent = car.parent || scene;
    parent.add(g);
    lotExitGateMesh = g;
  } catch (e) { lotExitGateMesh = null; /* gate is decoration */ }
  // The road is already there beyond the gate, beside the place,
  // so driving out joins it continuously instead of cutting to it.
  prepareJoinRoad(toKey, car, gate, dir, car.parent || scene);
  // Keys are caught in the capture phase and stopped, so W while
  // seated never steps him back out of the car and H never opens the
  // home chooser. The act's own key handler also stands aside while
  // the exit phase runs (see the lotExitActive guard there).
  lotExitKeyHandler = (e) => {
    if (!lotExitActive) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright' || k === 'c' || k === 'h' || k === 'm' || k === 'escape') {
      try { e.stopPropagation(); } catch (err) { /* ignore */ }
      try { e.preventDefault(); } catch (err) { /* ignore */ }
    }
    if (k === 'escape') { finishLotExitDrive({ skip: true }); return; }
    if (k === 'c' && !e.repeat) { toggleLotExitView(e); return; }
    if (k === 'h' && !e.repeat) { try { sfxHorn(1); } catch (err) { /* horn is decoration */ } return; }
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') {
      lotExitKeys[k] = true;
      // Latest pedal wins: GAS clears any brake still recorded down
      // (and the other way round), so a stuck input cannot reverse
      // the car after a stop.
      if (k === 'w' || k === 'arrowup') { lotExitKeys['s'] = false; lotExitKeys['arrowdown'] = false; drivePedalBrake = false; }
      if (k === 's' || k === 'arrowdown') { lotExitKeys['w'] = false; lotExitKeys['arrowup'] = false; drivePedalGas = false; }
    }
  };
  lotExitKeyUpHandler = (e) => {
    const k = (e.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') lotExitKeys[k] = false;
  };
  addEventListener('keydown', lotExitKeyHandler, true);
  addEventListener('keyup', lotExitKeyUpHandler, true);
  // Every drive-out is forward. In the lots the car is parked facing
  // the building with the gate behind it, and telling him to reverse
  // out left him stuck at Long Island City clicking GAS and BRAKE
  // while the car only crept backward (user recording 2026-12-13).
  // So when the gate is not ahead, the car first turns, visibly and
  // continuously, to face the gate; then GAS (or W) drives it out
  // forward and he steers into his lane, exactly like the rental
  // drive-out at the station where the gate is already ahead.
  const to = TRAVEL_PLACES[toKey];
  const destName = to ? to.name : 'your destination';
  const wantYaw = Math.atan2(gate.x - startX, gate.z - startZ);
  let yawDiff = wantYaw - lotExitYaw;
  while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
  while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
  const driveBanner = 'Driving out to ' + destName + ' - hold GAS (or W) to drive out forward, A/D or the arrow keys to steer. Drive through the green DRIVE OUT gate and steer into your lane to join the road. BRAKE (or S) brakes, and hold BRAKE at a stop to reverse. H to honk, Esc or Skip to go straight to the road.';
  lotExitTurn = Math.abs(yawDiff) > 0.6
    ? { from: lotExitYaw, to: lotExitYaw + yawDiff, t: 0, dur: Math.max(0.7, Math.abs(yawDiff) / 1.9), banner: driveBanner }
    : null;
  lotExitActive = true;
  try { showDriveControls(); } catch (e) { /* controls are best effort */ }
  try { showGetOutButton(); } catch (e) { /* button is best effort */ }
  try {
    showActionBanner(lotExitTurn
      ? 'Turning the car to face the DRIVE OUT gate, then hold GAS (or W) to drive out forward to ' + destName + '.'
      : driveBanner);
  } catch (e) { /* banner is best effort */ }
  try { toast('Drive out of the lot yourself - reach the green gate to join the road to ' + destName + '.'); } catch (e) { /* toast is best effort */ }
}
function updateLotExitDrive(dt, t) {
  if (!lotExitActive) return;
  // Stepped out of the car mid-exit (door click or Get out): the exit
  // is off, he is on foot again at the lot, and the Map button is
  // still there to pick a destination again.
  if (!parkedSeatActive || !lotExitCar) { cancelLotExitDrive(); return; }
  closeCarDoors(lotExitCar);
  if (lotExitTurn) {
    // Visible turn to face the gate, door shut, before he drives.
    lotExitTurn.t += dt;
    const k = Math.min(1, lotExitTurn.t / lotExitTurn.dur);
    const smooth = k * k * (3 - 2 * k);
    lotExitYaw = lotExitTurn.from + (lotExitTurn.to - lotExitTurn.from) * smooth;
    lotExitSpeed = 0;
    try {
      lotExitCar.position.set(lotExitX, 0, lotExitZ);
      lotExitCar.rotation.set(0, lotExitYaw, 0);
      rollCarWheels(lotExitCar, 0, Math.sign(lotExitTurn.to - lotExitTurn.from) * -1);
      positionDriveCamera(camera, lotExitCar, lotExitView, state.yaw, state.pitch);
    } catch (e) { /* car and camera are best effort */ }
    if (k >= 1) {
      const banner = lotExitTurn.banner;
      lotExitTurn = null;
      lotExitGear = newDriveGear();
      // GAS clicked while the car was turning still counts: drive
      // forward as soon as the turn finishes instead of ignoring
      // the clicks he already made.
      if (gasPedalDown() || lotExitKeys['w'] || lotExitKeys['arrowup']) {
        driveGasPulseUntil = Math.max(driveGasPulseUntil, performance.now() + 700);
      }
      try { showActionBanner(banner); } catch (e) { /* banner is best effort */ }
    }
    return;
  }
  const gas = lotExitKeys['w'] || lotExitKeys['arrowup'] || gasPedalDown();
  const brake = lotExitKeys['s'] || lotExitKeys['arrowdown'] || drivePedalBrake;
  const steer = ((lotExitKeys['d'] || lotExitKeys['arrowright']) ? 1 : 0) - ((lotExitKeys['a'] || lotExitKeys['arrowleft']) ? 1 : 0);
  lotExitSpeed = driveSpeedStep(lotExitSpeed, gas, brake, dt, LOT_EXIT_MAX_SPEED, LOT_EXIT_REVERSE_MAX, 0, lotExitGear);
  updateDriveGearIndicator(lotExitSpeed, lotExitGear);
  closeCarDoors(lotExitCar); // the door stays shut for the whole drive
  // Steering turns the car: D is always screen-right, and reversing
  // flips the sense, like a real car. No creep in the lot: the car
  // only moves when he drives it, so it never rolls into the gate
  // on its own.
  const prevX = lotExitX, prevZ = lotExitZ, prevYaw = lotExitYaw;
  let newYaw = lotExitYaw;
  if (lotExitSpeed !== 0) {
    newYaw -= steer * LOT_EXIT_STEER * dt * (lotExitSpeed > 0 ? 1 : -1) * Math.min(1, Math.abs(lotExitSpeed) / 3);
  }
  const fx = Math.sin(newYaw), fz = Math.cos(newYaw);
  const b = lotExitBounds;
  const gate0 = lotExitGate;
  let newX = Math.max(b.x[0], Math.min(b.x[1], lotExitX + fx * lotExitSpeed * dt));
  // The lot edge is a boundary, not a trigger: only the gate
  // corridor opens past it. Reversing or turning anywhere else
  // along the edge stays in the lot, continuous, no jump to the
  // road. Through the corridor he drives out onto the apron.
  const inCorridor = gate0 && Math.abs(newX - gate0.x) <= 1.35;
  let zLo = b.z[0], zHi = b.z[1];
  if (gate0 && gate0.dir === 1) zHi = inCorridor ? gate0.edge + 3.2 : gate0.edge;
  if (gate0 && gate0.dir === -1) zLo = inCorridor ? gate0.edge - 3.2 : gate0.edge;
  let newZ = Math.max(zLo, Math.min(zHi, lotExitZ + fz * lotExitSpeed * dt));
  const resolved = resolveLotMove(prevX, prevZ, prevYaw, newX, newZ, newYaw,
    collectLotBoxes(lotExitParent, lotExitCar, gate0));
  lotExitX = resolved.x; lotExitZ = resolved.z; lotExitYaw = resolved.yaw;
  if (resolved.hit && lotExitX === prevX && lotExitZ === prevZ) lotExitSpeed = 0;
  rollCarWheels(lotExitCar,
    (lotExitX - prevX) * Math.sin(lotExitYaw) + (lotExitZ - prevZ) * Math.cos(lotExitYaw), steer);
  try {
    lotExitCar.position.set(lotExitX, 0, lotExitZ);
    lotExitCar.rotation.set(0, lotExitYaw, 0);
  } catch (e) { /* car is best effort */ }
  // Camera: chase behind the car, or in-car from the driver's seat.
  try { positionDriveCamera(camera, lotExitCar, lotExitView, state.yaw, state.pitch); } catch (e) { /* camera is best effort */ }
  // No door swing while driving out: closeCarDoors above owns the
  // door, and a swing left from an earlier get-out must not reopen
  // it behind that call.
  if (mission2.visible) { try { updateGuardPatrol(t, dt); } catch (e) { /* guards are best effort */ } }
  // Driven fully through the gate, in the corridor, moving outward:
  // the lot is behind him and the road takes over. Nothing else
  // fires this, so reversing or turning near the exit can never
  // jump him onto the highway.
  const g = lotExitGate;
  if (g && Math.abs(lotExitX - g.x) <= 1.35 && (lotExitZ - prevZ) * g.dir > 0
    && ((g.dir === 1 && lotExitZ >= g.edge + 2.3) || (g.dir === -1 && lotExitZ <= g.edge - 2.3))) {
    finishLotExitDrive();
  }
}
function toggleLotExitView(ev) {
  try { cycleCameraView(ev); } catch (e) { /* camera state is best effort */ }
  lotExitView = getDriveCameraView();
  const b = document.getElementById('driveViewBtn');
  if (b) b.textContent = 'View: ' + cameraViewLabel() + ' person (C)';
  hideDriveHood();
}
function endLotExitPhase(keepGateMesh) {
  lotExitActive = false;
  lotExitKeys = {};
  if (lotExitKeyHandler) { removeEventListener('keydown', lotExitKeyHandler, true); lotExitKeyHandler = null; }
  if (lotExitKeyUpHandler) { removeEventListener('keyup', lotExitKeyUpHandler, true); lotExitKeyUpHandler = null; }
  if (lotExitGateMesh && !keepGateMesh) {
    try { (lotExitGateMesh.parent || scene).remove(lotExitGateMesh); } catch (e) { /* gate is decoration */ }
  }
  if (!keepGateMesh) lotExitGateMesh = null;
  lotExitGate = null; lotExitBounds = null;
  lotExitToKey = null; lotExitOnArrive = null;
  lotExitCar = null; lotExitParent = null; lotExitIsRental = false;
  lotExitSpeed = 0;
  lotExitTurn = null;
}
function finishLotExitDrive(opts) {
  if (!lotExitActive) return;
  const o = opts || {};
  const toKey = lotExitToKey, onArrive = lotExitOnArrive;
  const wasRental = lotExitIsRental;
  const car = lotExitCar;
  // Joining the lane is always forward, nose first with traffic:
  // a reverse carried through the gate (backing out, or a brake
  // hold that selected reverse) must not become reverse travel
  // on the road. Speed carries over as forward speed and the
  // gear starts in D; reversing on the road takes a fresh
  // deliberate hold BRAKE at a standstill.
  const speed = Math.abs(lotExitSpeed);
  const heldKeys = { ...lotExitKeys };
  const gear = { brakeDown: !!(drivePedalBrake || heldKeys['s'] || heldKeys['arrowdown']), reversing: false, stopped: false, pressAtStop: false, brakeHold: 0 };
  const view = lotExitView;
  const continuous = !o.skip && lotExitRoadPrepared && !!car;
  endLotExitPhase(continuous);
  try { hideDriveHood(); } catch (e) { /* hood is best effort */ }
  if (continuous) {
    // Driven through the gate: the same car, driver, camera, speed
    // and held keys carry onto the road that was already placed
    // beyond the gate. The lot stays visible behind him until he
    // is well onto the road. No cut, no jump, no new car.
    travelJoinGateMesh = lotExitGateMesh;
    lotExitGateMesh = null;
    lotExitRoadPrepared = false;
    parkedSeatActive = false; parkedSeat = null;
    hideGetOutButton();
    if (arrivalCar === car) arrivalCar = null;
    if (rentalExtraCar === car) rentalExtraCar = null;
    for (const m of [1, 2, 3]) if (parkedCars[m] === car) parkedCars[m] = null;
    startTravelDrive(toKey, onArrive, { continuous: true, car, speed, keys: heldKeys, view, gear });
    // The rental wrapper (pad, sign and hit box) stays at the
    // station; the car itself has driven away in the road scene.
    if (wasRental) { try { disposeStationRental(); } catch (e) { /* rental is best effort */ } }
    return;
  }
  // Escape or Skip is his explicit choice to go straight to the
  // road, as before. The prepared road beside the lot goes away
  // and the road drive starts in the usual place.
  cancelPreparedJoinRoad();
  try { hideActionBanner(); } catch (e) { /* banner is best effort */ }
  if (wasRental && car) {
    try { if (parkedSeatActive) getOutOfParkedCar(); } catch (e) { /* seat is best effort */ }
    try { disposeStationRental(); } catch (e) { /* rental is best effort */ }
  }
  startTravelDrive(toKey, onArrive);
}
function cancelLotExitDrive() {
  if (!lotExitActive) return;
  endLotExitPhase();
  cancelPreparedJoinRoad();
  // He stepped out and the drive is off: the rental flag must not
  // stay set, or the next drive he takes would be mislabelled a
  // rental drive (rental car, rental banner, rental drive-in).
  travelRental = false;
  if (!mission1Started) setObjectives(['Take the rental car to the water facility: walk to the rental car and click it'], 0);
  try { hideDriveControls(); } catch (e) { /* controls are best effort */ }
  try { hideActionBanner(); } catch (e) { /* banner is best effort */ }
  try { hideGetOutButton(); } catch (e) { /* button is best effort */ }
  // He stepped out at the lot: the drive is off, he is on foot
  // again, and the destination he picked stays his until he picks
  // another. The car stays where he left it.
}
// ---------- Driving into the lot ----------
// The drive-out in reverse: a road drive never parks the car itself.
// When the miles run out, the car waits at the destination entrance
// and the player drives it in himself, into the marked bay in front
// of the building, and only when he has parked it does the arrival
// complete. Bounds, gate and driving mirror the drive-out phase, so
// the two ends of a trip feel like one journey. A Skip or Escape is
// his explicit choice, so it parks at once, as before.
let lotEntryActive = false, lotEntryToKey = null, lotEntryOnArrive = null, lotEntryMode = null, lotEntryMission = 0, lotEntryIsRental = false;
let lotEntryCar = null, lotEntrySpeed = 0, lotEntryYaw = 0, lotEntryX = 0, lotEntryZ = 0;
let lotEntryBounds = null, lotEntrySpot = null, lotEntrySpotMesh = null;
let lotEntryView = 'chase';
let lotEntryKeys = {};
let lotEntryGear = newDriveGear();
let lotEntryKeyHandler = null, lotEntryKeyUpHandler = null;
const LOT_ENTRY_MAX_SPEED = 6, LOT_ENTRY_REVERSE_MAX = 3, LOT_ENTRY_STEER = 1.6;
// The car the player just parked himself, for the arrival to adopt:
// showArrivalBeat (the shared lot) and parkPlayerCar (a mission lot)
// take this car instead of placing a fresh one in the bay. Set by
// finishLotEntryDrive just before the arrival runs, consumed by the
// arrival, and cleared either way.
let lotEntryParkedCar = null; // { car, mission } - mission null for the shared lot
function buildLotEntryMarker(parent, spot) {
  // Two green posts at the bay entrance and a PARK HERE board above,
  // mirroring the green DRIVE OUT gate: the way in is as visible as
  // the way out.
  const g = new THREE.Group();
  g.name = 'lotEntrySpot';
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2e7a4a, emissive: 0x2e7a4a, emissiveIntensity: 0.7, roughness: 0.6 });
  for (const px of [-1.6, 1.6]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.2, 0.25), postMat);
    post.position.set(px, 1.6, 0); g.add(post);
  }
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: signTexture('PARK HERE', '#1a2a44', '#ffd166', ''), transparent: true, depthWrite: false }));
  label.scale.set(4.8, 1.2, 1); label.position.set(0, 3.6, 0); g.add(label);
  g.position.set(spot.x, 0, spot.z + 2.9);
  parent.add(g);
  return g;
}
function beginLotEntryDrive(toKey, onArrive, opts) {
  const o = opts || {};
  const mode = o.mode || 'lot';
  const place = TRAVEL_PLACES[toKey];
  const isRental = !!o.isRental;
  // The lot he drives into: the shared arrival lot for a store, home,
  // visit or landmark, and the mission's own lot for a mission leg.
  // The marked bay is the same spot the old arrival parked in; the
  // entrance is south of it, facing the building.
  let mission = 0, spot, start, bounds, parent;
  if (mode === 'mission' && place && place.mission) {
    mission = place.mission;
    const p = PARKING[mission];
    spot = { x: p.carX, z: p.carZ };
    // The bridge lot sits on the approach apron, outside the narrow
    // deck walk bounds, so its box is the apron, not the deck.
    const area = mission === 3 ? { x: [2, 14], z: [6.75, 16.75] } : VIEWS[mission];
    bounds = { x: [Math.max(area.x[0], p.carX - 3.5), Math.min(area.x[1], p.carX + 3.5)],
               z: [Math.max(area.z[0], p.carZ - 3.5), Math.min(area.z[1], p.carZ + 6.5)] };
    start = { x: p.carX, z: Math.min(p.carZ + 6, bounds.z[1] - 1.8) };
    parent = mission === 1 ? mission1 : mission === 2 ? mission2 : mission3;
    // The marked bay is his: the car already parked in it from an
    // earlier visit goes before he drives in, so the PARK HERE spot
    // is always clear and he never drives into a parked car there.
    // The rental's second-bay car stays, as a real obstacle beside
    // the bay, not in it.
    try { disposeCarGroup(parkedCars[mission]); } catch (e) { /* ignore */ }
    parkedCars[mission] = null;
    try {
      const spotRect = parkedSedanRect(spot.x, spot.z);
      const spotBox = { x0: spotRect[0], z0: spotRect[1], x1: spotRect[2], z1: spotRect[3] };
      for (const c of [...parent.children]) {
        if (!c || c === rentalExtraCar || !c.userData || !c.userData.headPos) continue;
        if (rectsOverlap(carBoxAt(c.position.x, c.position.z, c.rotation.y), spotBox)) disposeCarGroup(c);
      }
    } catch (e) { /* bay clearing is best effort */ }
    // The mission scene is the scene now: the yard, not the road.
    mission1.visible = mission === 1; mission2.visible = mission === 2; mission3.visible = mission === 3;
    if (travelGroup) travelGroup.visible = false;
    if (trekGroup) trekGroup.visible = false;
    if (arrivalGroup) arrivalGroup.visible = false;
  } else {
    spot = { x: -1.4, z: 2 };
    start = { x: -1.4, z: 12 };
    bounds = { x: [-6, 6], z: [-1.5, 13.5] };
    if (!arrivalGroup) buildArrivalLot();
    arrivalSavedMissionVis = [mission1.visible, mission2.visible, mission3.visible];
    mission1.visible = false; mission2.visible = false; mission3.visible = false;
    if (travelGroup) travelGroup.visible = false;
    if (trekGroup) trekGroup.visible = false;
    buildArrivalFacade(toKey);
    // A stale arrival car from an earlier visit goes, so the lot
    // holds only the car he drives in.
    try { disposeCarGroup(arrivalCar); } catch (e) { /* ignore */ }
    arrivalCar = null;
    try {
      const spotRect = parkedSedanRect(spot.x, spot.z);
      const spotBox = { x0: spotRect[0], z0: spotRect[1], x1: spotRect[2], z1: spotRect[3] };
      for (const c of [...arrivalGroup.children]) {
        if (!c || !c.userData || !c.userData.headPos) continue;
        if (rectsOverlap(carBoxAt(c.position.x, c.position.z, c.rotation.y), spotBox)) disposeCarGroup(c);
      }
    } catch (e) { /* bay clearing is best effort */ }
    arrivalGroup.visible = true;
    parent = arrivalGroup;
  }
  // The car he drove on the road: his own car, or the rental sedan
  // on the rental hop. It waits at the lot entrance, facing the
  // building, and he drives it into the marked bay himself.
  let car = null;
  try { car = isRental ? buildRentalCar() : buildPlayerCar(); } catch (e) { car = null; }
  if (!car) {
    // No car to drive in: fall back to the old arrival, parked as before.
    if (onArrive) { try { onArrive(); } catch (e) { /* arrival is best effort */ } }
    arrivedByDrive = false;
    return;
  }
  car.position.set(start.x, 0, start.z);
  car.rotation.y = Math.PI; // facing north, toward the building
  parent.add(car);
  lotEntryToKey = toKey; lotEntryOnArrive = onArrive; lotEntryMode = mode; lotEntryMission = mission; lotEntryIsRental = isRental;
  lotEntryCar = car;
  lotEntryParent = parent;
  lotEntrySpot = spot; lotEntryBounds = bounds;
  lotEntryX = start.x; lotEntryZ = start.z;
  lotEntryYaw = Math.PI;
  lotEntrySpeed = 0; state.yaw = 0; state.pitch = 0; try { setThirdPerson(true); } catch (e) { /* camera state is best effort */ } lotEntryView = getDriveCameraView();
  lotEntryKeys = {};
  lotEntryGear = newDriveGear();
  closeCarDoors(car);
  // The marked spot: the PARK HERE marker at the bay entrance.
  try { lotEntrySpotMesh = buildLotEntryMarker(parent, spot); } catch (e) { lotEntrySpotMesh = null; /* marker is decoration */ }
  // Seat the driver in the car by hand, not through the parked seat:
  // there is no Get out button during the drive-in, so he cannot step
  // out mid-entry and strand the arrival. Escape or Skip parks at once.
  // The seat base is y 0.35, the same seat as the parked seat: at 0.02
  // his head sat buried below the cabin floor and his feet dangled
  // below the body, and at 0.44 the Ara rig's head poked through the
  // sedan roof (see the parked seat note).
  try {
    const driver = getAvatar();
    try { if (driver.parent) driver.parent.remove(driver); } catch (e) { /* ignore */ }
    setAvatarPose('sit');
    driver.visible = true;
    driver.position.set(-0.38, 0.35, 0.35);
    driver.rotation.set(0, 0, 0);
    driver.scale.set(0.62, 0.62, 0.62);
    car.add(driver);
  } catch (e) { /* driver is best effort */ }
  camBounds = bounds;
  // Keys are caught in the capture phase and stopped, as in the
  // drive-out: W while driving in never steps him out, and H never
  // opens the home chooser.
  lotEntryKeyHandler = (e) => {
    if (!lotEntryActive) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright' || k === 'c' || k === 'h' || k === 'm' || k === 'escape') {
      try { e.stopPropagation(); } catch (err) { /* ignore */ }
      try { e.preventDefault(); } catch (err) { /* ignore */ }
    }
    if (k === 'escape') { finishLotEntryDrive(true); return; }
    if (k === 'c' && !e.repeat) { toggleLotEntryView(e); return; }
    if (k === 'h' && !e.repeat) { try { sfxHorn(1); } catch (err) { /* horn is decoration */ } return; }
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') {
      lotEntryKeys[k] = true;
      if (k === 'w' || k === 'arrowup') { lotEntryKeys['s'] = false; lotEntryKeys['arrowdown'] = false; drivePedalBrake = false; }
      if (k === 's' || k === 'arrowdown') { lotEntryKeys['w'] = false; lotEntryKeys['arrowup'] = false; drivePedalGas = false; }
    }
  };
  lotEntryKeyUpHandler = (e) => {
    const k = (e.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') lotEntryKeys[k] = false;
  };
  addEventListener('keydown', lotEntryKeyHandler, true);
  addEventListener('keyup', lotEntryKeyUpHandler, true);
  lotEntryActive = true;
  try { showDriveControls(); } catch (e) { /* controls are best effort */ }
  try { hideDriveHood(); } catch (e) { /* hood is best effort */ }
  const destName = place ? place.name : 'your destination';
  try { showActionBanner('Park in front of the ' + destName + ' - drive into the green PARK HERE spot. Hold GAS (or W) to drive forward, A/D or the arrow keys to steer, BRAKE (or S) to brake, hold BRAKE at a stop to reverse. Gear shows by the pedals: D forward, N stopped, R reverse. H to honk, Esc or Skip to park at once.'); } catch (e) { /* banner is best effort */ }
  try { toast('Drive in and park the car yourself - stop inside the green PARK HERE spot.'); } catch (e) { /* toast is best effort */ }
}
function updateLotEntryDrive(dt, t) {
  if (!lotEntryActive) return;
  // The car is gone: park at once, so the arrival still runs instead
  // of stranding the drive-in with nothing to drive.
  if (!lotEntryCar) { finishLotEntryDrive(true); return; }
  const gas = lotEntryKeys['w'] || lotEntryKeys['arrowup'] || gasPedalDown();
  const brake = lotEntryKeys['s'] || lotEntryKeys['arrowdown'] || drivePedalBrake;
  const steer = ((lotEntryKeys['d'] || lotEntryKeys['arrowright']) ? 1 : 0) - ((lotEntryKeys['a'] || lotEntryKeys['arrowleft']) ? 1 : 0);
  lotEntrySpeed = driveSpeedStep(lotEntrySpeed, gas, brake, dt, LOT_ENTRY_MAX_SPEED, LOT_ENTRY_REVERSE_MAX, 0, lotEntryGear);
  updateDriveGearIndicator(lotEntrySpeed, lotEntryGear);
  closeCarDoors(lotEntryCar);
  // Steering turns the car: D is always screen-right, and reversing
  // flips the sense, like a real car. No creep in the lot: the car
  // only moves when he drives it, so it never rolls into the spot
  // on its own.
  const prevX = lotEntryX, prevZ = lotEntryZ, prevYaw = lotEntryYaw;
  let newYaw = lotEntryYaw;
  if (lotEntrySpeed !== 0) {
    newYaw -= steer * LOT_ENTRY_STEER * dt * (lotEntrySpeed > 0 ? 1 : -1) * Math.min(1, Math.abs(lotEntrySpeed) / 3);
  }
  const fx = Math.sin(newYaw), fz = Math.cos(newYaw);
  const b = lotEntryBounds;
  const newX = Math.max(b.x[0], Math.min(b.x[1], lotEntryX + fx * lotEntrySpeed * dt));
  const newZ = Math.max(b.z[0], Math.min(b.z[1], lotEntryZ + fz * lotEntrySpeed * dt));
  // Parked cars, people and the building are solid while parking:
  // he stops at them and slides along, never enters them.
  const resolved = resolveLotMove(prevX, prevZ, prevYaw, newX, newZ, newYaw,
    collectLotBoxes(lotEntryParent, lotEntryCar, null));
  lotEntryX = resolved.x; lotEntryZ = resolved.z; lotEntryYaw = resolved.yaw;
  if (resolved.hit && lotEntryX === prevX && lotEntryZ === prevZ) lotEntrySpeed = 0;
  rollCarWheels(lotEntryCar,
    (lotEntryX - prevX) * Math.sin(lotEntryYaw) + (lotEntryZ - prevZ) * Math.cos(lotEntryYaw), steer);
  try {
    lotEntryCar.position.set(lotEntryX, 0, lotEntryZ);
    lotEntryCar.rotation.set(0, lotEntryYaw, 0);
  } catch (e) { /* car is best effort */ }
  // Camera: chase behind the car, or in-car from the driver's seat.
  try { positionDriveCamera(camera, lotEntryCar, lotEntryView, state.yaw, state.pitch); } catch (e) { /* camera is best effort */ }
  // The yard stays alive while he parks: guards keep walking their
  // patrol, but only once they exist (before the mission starts the
  // line is not built yet, and the patrol must not build it early).
  if (mission2.visible) { try { if (guardPatrol && guardPatrol.length) updateGuardPatrol(t, dt); } catch (e) { /* guards are best effort */ } }
  // Parked: the car is stopped inside the marked bay, facing the
  // building. Then the arrival completes.
  const s = lotEntrySpot;
  if (s && Math.abs(lotEntryX - s.x) <= 0.8 && Math.abs(lotEntryZ - s.z) <= 0.9
    && Math.cos(lotEntryYaw) <= -0.7 && Math.abs(lotEntrySpeed) <= 0.5) {
    finishLotEntryDrive(false);
  }
}
function toggleLotEntryView(ev) {
  try { cycleCameraView(ev); } catch (e) { /* camera state is best effort */ }
  lotEntryView = getDriveCameraView();
  const b = document.getElementById('driveViewBtn');
  if (b) b.textContent = 'View: ' + cameraViewLabel() + ' person (C)';
  hideDriveHood();
}
function endLotEntryPhase() {
  lotEntryActive = false;
  lotEntryKeys = {};
  if (lotEntryKeyHandler) { removeEventListener('keydown', lotEntryKeyHandler, true); lotEntryKeyHandler = null; }
  if (lotEntryKeyUpHandler) { removeEventListener('keyup', lotEntryKeyUpHandler, true); lotEntryKeyUpHandler = null; }
  if (lotEntrySpotMesh) {
    try { (lotEntrySpotMesh.parent || scene).remove(lotEntrySpotMesh); } catch (e) { /* marker is decoration */ }
    lotEntrySpotMesh = null;
  }
  lotEntrySpot = null; lotEntryBounds = null; lotEntryParent = null;
  lotEntryToKey = null; lotEntryOnArrive = null; lotEntryMode = null; lotEntryMission = 0; lotEntryIsRental = false;
  lotEntryCar = null; lotEntrySpeed = 0;
}
function finishLotEntryDrive(parkAtOnce) {
  if (!lotEntryActive) return;
  const toKey = lotEntryToKey, onArrive = lotEntryOnArrive;
  const mode = lotEntryMode, mission = lotEntryMission;
  const car = lotEntryCar;
  const spot = lotEntrySpot;
  endLotEntryPhase();
  try { hideDriveControls(); } catch (e) { /* controls are best effort */ }
  try { hideActionBanner(); } catch (e) { /* banner is best effort */ }
  try { hideDriveHood(); } catch (e) { /* hood is best effort */ }
  // A Skip or Escape parks at once: snap the car into the marked bay,
  // facing the building, exactly as the old arrival left it.
  if (parkAtOnce && car && spot) {
    try { car.position.set(spot.x, 0, spot.z); car.rotation.y = Math.PI; } catch (e) { /* car is best effort */ }
  }
  // The driver steps out of the drive-in car first, on his feet, so
  // the arrival that follows seats him (or stands him) the way it
  // always did: the drive-in never leaves him stuck in a car with no
  // seat state.
  try {
    const driver = getAvatar();
    if (car && driver && driver.parent === car) { try { car.remove(driver); } catch (e) { /* ignore */ } }
    setAvatarPose('stand');
    driver.scale.set(1, 1, 1);
    driver.rotation.set(0, 0, 0);
    driver.visible = false;
    detachAvatar();
  } catch (e) { /* ignore */ }
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  // The car he just parked is the arrival car: the arrival adopts it
  // instead of placing a fresh car in the bay.
  lotEntryParkedCar = car ? { car, mission: mode === 'mission' ? mission : null } : null;
  if (onArrive) { try { onArrive(); } catch (e) { /* arrival is best effort */ } }
  lotEntryParkedCar = null;
  // The mission start consumes arrivedByDrive (seatIfDrove /
  // applyDriveSpawn); clear it either way, as endTravelDrive did, so
  // a store, home or landmark arrival never leaves it set for later.
  arrivedByDrive = false;
}

// The drive itself: hide the missions, show the road, and drive the
// camera forward through the city in the player's own car. The banner
// names the car and counts the miles down. The drive takes longer for a
// far place, so the distance feels real. Any key or click skips to arrival.
// The car waiting in the current mission's lot, when the player is
// standing in that mission's scene and the car is parked there: the
// drive he is about to take leaves from that car. Null when he is
// already seated in a parked car, standing at the arrival lot, or
// anywhere the mission lot car is not (the drive then starts the
// usual way). At the water facility his own car (beside the rental)
// is the one he drives away in.
function departureLotCar() {
  if (parkedSeatActive || atParkedLot) return null;
  // The lot is the current place's mission lot when standing at a
  // mission place (a revisit parks there too), else the current
  // mission's lot.
  const place = TRAVEL_PLACES[currentPlaceKey];
  const m = (place && place.type === 'mission') ? place.mission : state.mission;
  const group = m === 1 ? mission1 : m === 2 ? mission2 : mission3;
  if (!group || !group.visible) return null;
  if (parkedPlaceKey !== MISSION_PLACE[m]) return null;
  if (m === 1 && rentalExtraCar) return rentalExtraCar;
  return parkedCars[m] || null;
}
function startTravelDrive(toKey, onArrive, opts) {
  const o = opts || {};
  const continuous = !!(o.continuous && o.car);
  if (travelActive) return;
  // A drive can never legitimately start mid-trek (the map stays
  // closed during the walk), but clear the trek state defensively
  // so no stray path can leave the trek street or guide orphaned.
  if (trekActive) {
    trekActive = false;
    if (trekGroup) trekGroup.visible = false;
    trekOnArrive = null; trekToKey = null;
    hideTrekGuide();
  }
  const to = TRAVEL_PLACES[toKey];
  // Leaving from a parked seat (the departure beat seated him in the
  // lot car, or he got in at the arrival lot): clear the seat state
  // and the arrival lot before the drive takes over. The drive car
  // build below reparents the avatar out of the parked car.
  if (parkedSeatActive) { parkedSeatActive = false; parkedSeat = null; hideGetOutButton(); }
  hideGetInButton();
  buildTravelScene();
  // Dress the road for the destination's part of New York.
  applyDriveArea(toKey);
  if (continuous) {
    // He drove through the gate onto the road placed beside the
    // place: the lot stays visible behind him until he is well
    // onto the road (finishJoinRoad hides it out of sight).
    travelJoinGroups = [mission1, mission2, mission3, arrivalGroup, astoriaGroup].filter(g => g && g.visible);
  } else {
    if (arrivalGroup) arrivalGroup.visible = false;
    if (astoriaGroup) astoriaGroup.visible = false;
    astoriaActive = false;
    try { setAstoriaCarBox(false); } catch (e) { /* car box is best effort */ }
    atParkedLot = false;
    mission1.visible = false; mission2.visible = false; mission3.visible = false;
    travelGroup.position.set(0, 0, 0);
    travelGroup.rotation.set(0, 0, 0);
  }
  travelGroup.visible = true;
  // Warm up the destination's shader programs now, while the drive
  // transition covers it: the first real render of a mission scene
  // otherwise compiles dozens of programs in one frame, which on a
  // slow or software renderer stalls the arrival for a long time
  // (the canvas keeps showing the drive street while the game state
  // has already arrived). Compiling here, with only the destination
  // group shown, matches the light state the arrival frame renders.
  try {
    const destGroup = to && to.mission === 1 ? mission1 : to && to.mission === 2 ? mission2 : to && to.mission === 3 ? mission3 : null;
    if (!continuous && destGroup && typeof renderer.compile === 'function') {
      travelGroup.visible = false;
      destGroup.visible = true;
      // compile() only initialises programs for objects inside the
      // camera frustum, and the camera is wherever the last scene
      // left it (inside the valve room, facing away from the
      // substation yard) - so the old warm-up compiled almost
      // nothing of the destination and the first real frame still
      // paid for every program. Point the camera at the whole
      // destination group for the compile, then put it back.
      const savedPos = camera.position.clone();
      const savedQuat = camera.quaternion.clone();
      camera.position.set(0, 10, 28);
      camera.lookAt(0, 1, 0);
      camera.updateMatrixWorld(true);
      renderer.compile(scene, camera);
      camera.position.copy(savedPos);
      camera.quaternion.copy(savedQuat);
      camera.updateMatrixWorld(true);
      destGroup.visible = false;
      travelGroup.visible = true;
    }
  } catch (e) { /* warm-up is best effort */ }
  travelActive = true; window.__lsTravelActive = true;
  // Driving away means he has left the valve room: clear the flag so it
  // cannot leak into the next scene. Mission 1 ends with the device
  // click INSIDE the valve room, and the travel starts from there; with
  // the flag still set, resetView at the next mission kept the valve
  // room bounds and the get-out clamped the player into that tiny box
  // at the substation control room (Mission 2 arrival trap).
  inValveRoom = false;
  travelT = 0; travelOnArrive = onArrive; travelToKey = toKey;
  // Fresh traffic state for this trip: the scene is shared across
  // drives, so a signal or honk cooldown from the last trip must not
  // carry over. Cars start in their own lanes, indicators dark, and
  // the first lane-change signal comes 2-6 s into the drive.
  for (const c of travelCars) {
    c.signal = null; c.phase = null; c.phaseUntil = 0;
    c.nextSignal = 2 + Math.random() * 4; c.honkAt = 0;
    c.group.position.x = c.baseX;
    updateCarSignal(c, 0);
  }
  travelMiles = getMiles(mapFromKey, toKey);
  // A same-place leg (the rental hop from the Rondout platform to the
  // water facility, reservoir to reservoir) is a real short drive, not a
  // zero drive: 0 miles made the banner read "0 miles to go" from the
  // start, so give it a short real distance.
  if (travelMiles <= 0) travelMiles = 8;
  travelStartWall = Date.now();
  travelLastMilesShown = -1;
  travelFuelCounted = 0;
  // An empty tank never blocks a drive: the car still drives, the gauge
  // sits empty, and the game prompts to refuel at a Filling Station.
  if (!travelRental && getFuel() <= 0) toast('Fuel empty - the car still drives, but stop at a Filling Station to refuel for 0.5 ZAMA.');
  // No countdown: the miles count down only by forward distance
  // driven, so the drive ends when the miles reach zero and never on
  // a clock. At full speed (12 m/s) a leg takes as long as it used
  // to (the 85-mile Reservoir to Substation leg is 60 seconds, a
  // short hop is 12 seconds), but cruising, reversing or dawdling
  // never ends it early. The road loops, so a cruise never runs out
  // of road; Skip and Escape always arrive at once.
  travelDrivenMiles = 0;
  const travelFullSpeedSecs = Math.min(60, Math.max(12, Math.round(travelMiles / 85 * 60)));
  travelMilesPerMetre = travelMiles / (DRIVE_MAX_SPEED * travelFullSpeedSecs);
  // The drive follows the live New York clock, not the mission's old
  // fixed time, so the road looks like the real New York time.
  applyNewYorkClock(true);
  // The player's own car, in the equipped colour, with the driver (the
  // player avatar) seated inside. The car faces -z (the driving
  // direction), so it is rotated PI from the builder's +z front. The
  // old drive car is disposed first, so a car bought since the last
  // drive shows up and no stale car stays in the scene.
  try {
    if (driveCar && driveCar !== o.car) {
      try { travelGroup.remove(driveCar); } catch (e) { /* ignore */ }
      try {
        driveCar.traverse(m => {
          try { if (m.geometry) m.geometry.dispose(); } catch (e) { /* ignore */ }
          try {
            const mats = Array.isArray(m.material) ? m.material : (m.material ? [m.material] : []);
            for (const mm of mats) { try { mm.dispose(); } catch (e) { /* ignore */ } }
          } catch (e) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      driveCar = null;
    }
    if (continuous) {
      // The same car he drove out of the lot, attached to the road
      // scene without moving it in the world. The driver stays
      // seated in it exactly as he was at the gate.
      driveCar = o.car;
      travelGroup.attach(driveCar);
      try {
        const joinEuler = new THREE.Euler().setFromQuaternion(driveCar.quaternion, 'YXZ');
        driveCar.rotation.set(0, joinEuler.y, 0);
      } catch (e) { /* heading normalize is best effort */ }
      driveCar.position.y = 0;
      driveCarX = driveCar.position.x;
      const driver = getAvatar();
      if (driver.parent !== driveCar) {
        try { if (driver.parent) driver.parent.remove(driver); } catch (e) { /* ignore */ }
        setAvatarPose('sit');
        driver.visible = true;
        driver.position.set(-0.38, 0.35, 0.35);
        driver.rotation.set(0, 0, 0);
        driver.scale.set(0.62, 0.62, 0.62);
        driveCar.add(driver);
      }
    } else {
      // The rental drive uses the plain rental sedan, not his own car.
      driveCar = travelRental ? buildRentalCar() : buildPlayerCar();
      driveCar.rotation.y = Math.PI;
      driveCar.position.set(DRIVE_LANE_X, 0, 4);
      driveCarX = DRIVE_LANE_X;
      travelGroup.add(driveCar);
      const driver = getAvatar();
      try { if (driver.parent) driver.parent.remove(driver); } catch (e) { /* ignore */ }
      setAvatarPose('sit');
      driver.visible = true;
      // Driver's seat, left side, sitting in the cabin at seat base
      // y 0.35 and scale 0.62: head at 1.22 m, crown under the roof,
      // feet inside the body, seen through the glass. He faces the
      // car's forward (+z local).
      driver.position.set(-0.38, 0.35, 0.35);
      driver.rotation.set(0, 0, 0);
      driver.scale.set(0.62, 0.62, 0.62);
      driveCar.add(driver);
    }
  } catch (e) { if (!continuous) driveCar = null; }
  if (!continuous) {
    camera.position.set(DRIVE_LANE_X, 1.7, 4);
    state.yaw = 0; state.pitch = 0;
  }
  hideDriveHood();
  updateDriveBanner();
  // Drive controls: no more "any key skips" - the drive is driven now.
  // W is gas, S is brake then reverse, A/D steer left/right, C switches
  // the camera view, Escape (or the Skip button) arrives at once. The
  // on-screen GAS and BRAKE pedals do the same on touch.
  driveSpeed = continuous && isFinite(o.speed) ? Math.abs(o.speed) : DRIVE_CREEP_SPEED;
  driveGear = continuous && o.gear ? { brakeDown: !!o.gear.brakeDown, reversing: false, stopped: false, pressAtStop: false, brakeHold: 0 } : newDriveGear();
  if (driveCar) closeCarDoors(driveCar); // the road drive starts with the door fully shut
  try { setThirdPerson(true); } catch (e) { /* camera state is best effort */ }
  driveView = continuous && o.view ? o.view : getDriveCameraView();
  driveKeys.w = driveKeys.a = driveKeys.s = driveKeys.d = false;
  driveKeys.arrowup = driveKeys.arrowleft = driveKeys.arrowdown = driveKeys.arrowright = false;
  if (continuous && o.keys) {
    for (const k of ['w', 'a', 's', 'd', 'arrowup', 'arrowleft', 'arrowdown', 'arrowright']) driveKeys[k] = !!o.keys[k];
  } else {
    // Pedals too: a pedal press whose release was lost (pointer
    // capture dropped, focus change) would brake the car to a
    // standstill (or reverse it) for the whole drive while the
    // miles never counted down.
    drivePedalGas = false; drivePedalBrake = false;
  }
  if (continuous && driveCar) {
    try { positionDriveCamera(camera, driveCar, driveView, state.yaw, state.pitch); } catch (e) { /* camera is best effort */ }
  }
  driveKeyHandler = (e) => {
    if (!travelActive) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'escape') { endTravelDrive(true); return; }
    if (k === 'c' && !e.repeat) { e.stopPropagation(); e.preventDefault(); toggleDriveView(e); return; }
    // Horn: H honks the car horn, one short honk per press (key
    // repeat does not re-honk). The H key is free during a drive:
    // the home chooser's H is guarded by __lsHomeActive /
    // __lsTravelActive, so it never fires here.
    if (k === 'h' && !e.repeat) { try { sfxHorn(1); } catch (e) { /* horn is decoration */ } return; }
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') {
      driveKeys[k] = true;
      if (k === 'w' || k === 'arrowup') { driveKeys['s'] = false; driveKeys['arrowdown'] = false; drivePedalBrake = false; }
      if (k === 's' || k === 'arrowdown') { driveKeys['w'] = false; driveKeys['arrowup'] = false; drivePedalGas = false; }
    }
  };
  driveKeyUpHandler = (e) => {
    const k = (e.key || '').toLowerCase();
    if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k === 'arrowup' || k === 'arrowleft' || k === 'arrowdown' || k === 'arrowright') driveKeys[k] = false;
  };
  addEventListener('keydown', driveKeyHandler);
  addEventListener('keyup', driveKeyUpHandler);
  showDriveControls();
}
function updateDriveBanner() {
  const to = TRAVEL_PLACES[travelToKey];
  if (!to) return;
  const car = getEquippedCarDef();
  const left = Math.max(0, Math.round(travelMiles - travelDrivenMiles));
  if (left === travelLastMilesShown) return;
  travelLastMilesShown = left;
  if (travelRental) showActionBanner('Driving the rental car to the water facility - ' + left + ' miles to go. Hold GAS (or W) to drive forward, A/D or the arrow keys to steer, BRAKE (or S) to brake, hold BRAKE at a stop to reverse. Gear shows by the pedals: D forward, N stopped, R reverse. C to switch view, H to honk, Esc or Skip to arrive.');
  else showActionBanner('Driving your ' + car.name + ' to ' + to.name + ' - ' + left + ' miles to go. Hold GAS (or W) to drive forward, A/D or the arrow keys to steer, BRAKE (or S) to brake, hold BRAKE at a stop to reverse. Gear shows by the pedals: D forward, N stopped, R reverse. C to switch view, H to honk, Esc or Skip to arrive.');
}
function endTravelDrive(fromSkip) {
  if (!travelActive) return;
  travelActive = false; window.__lsTravelActive = false;
  hideChatter(travelChatterBubbles); travelChatter.picks = []; travelChatter.timer = 0;
  if (travelGroup) travelGroup.visible = false;
  finishJoinRoad();
  if (travelGroup) { travelGroup.position.set(0, 0, 0); travelGroup.rotation.set(0, 0, 0); }
  hideDriveHood();
  hideActionBanner();
  hideDriveControls();
  if (driveKeyHandler) { try { removeEventListener('keydown', driveKeyHandler); } catch (e) { /* ignore */ } driveKeyHandler = null; }
  if (driveKeyUpHandler) { try { removeEventListener('keyup', driveKeyUpHandler); } catch (e) { /* ignore */ } driveKeyUpHandler = null; }
  driveView = 'chase'; driveSpeed = 0;
  // The driver (player avatar) gets out of the car: put him back on
  // his feet, at full size, and detach him from the car so the next
  // scene's presence hook can place him at the player position. The
  // car stays in travelGroup, which is hidden, so no car mesh is left
  // stuck to the camera after the drive.
  try {
    const driver = getAvatar();
    if (driveCar && driver && driver.parent === driveCar) {
      try { driveCar.remove(driver); } catch (e) { /* ignore */ }
    }
    setAvatarPose('stand');
    driver.scale.set(1, 1, 1);
    driver.rotation.set(0, 0, 0);
    driver.visible = false;
    detachAvatar();
  } catch (e) { /* ignore */ }
  // Third person after every drive, so the player sees himself at the
  // destination instead of arriving in first person with no avatar.
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  if (travelToKey) currentPlaceKey = travelToKey;
  // Fuel: charge the miles not yet counted (a skipped drive still burns
  // its miles). The rental car has its own tank, so the rental drive
  // burns none of his. An empty tank never blocks the drive: the car
  // already arrived, the gauge sits empty, and the game prompts to
  // refuel.
  if (!travelRental && travelMiles > 0) {
    const remaining = travelMiles - travelFuelCounted;
    if (remaining > 0) consumeFuelMiles(remaining);
    travelFuelCounted = 0;
    if (getFuel() <= 0) toast('Fuel empty - the car still drives, but stop at a Filling Station to refuel for 0.5 ZAMA.');
  }
  const cb = travelOnArrive; travelOnArrive = null;
  const destKey = travelToKey; travelToKey = null;
  const wasRental = travelRental;
  // The arrival that follows knows the player drove in, so a mission
  // start can stand him beside the parked car. The flag is consumed by
  // the mission start (applyDriveSpawn) and cleared here either way, so
  // a store, home or landmark arrival never leaves it set for later.
  // No automatic parking: when the drive ends on its own miles, he
  // drives in and parks the car himself in front of the building (see
  // beginLotEntryDrive), and the flag stays set until that arrival
  // runs. A Skip or Escape is his explicit choice, so it parks as
  // before, straight to the destination.
  arrivedByDrive = true;
  const driveInMode = cb && cb.__lsDriveIn;
  if (cb && !fromSkip && driveInMode) {
    beginLotEntryDrive(destKey, cb, { isRental: wasRental, mode: driveInMode });
  } else {
    if (cb) cb();
    arrivedByDrive = false;
  }
  travelRental = false;
}
// Keep the drive camera inside the road corridor: orbiting or the
// close view must never put it inside a lamp pole, a tree or the
// roadside dressing between the camera and the car (user screenshot
// 2026-12-13, a pole filling the middle of the frame). The camera
// is pulled toward the car until its road-local x is inside the
// corridor, so the car stays framed and nothing blocks the view.
function clampDriveCameraToRoad(car) {
  if (!car || !travelGroup) return;
  try {
    travelGroup.updateMatrixWorld(true);
    const local = travelGroup.worldToLocal(camera.position.clone());
    if (Math.abs(local.x) <= 8.2) return;
    const carLocal = travelGroup.worldToLocal(car.getWorldPosition(new THREE.Vector3()));
    const dx = local.x - carLocal.x;
    if (Math.abs(dx) < 0.01) return;
    const want = (local.x > 0 ? 8.2 : -8.2);
    const k = (want - carLocal.x) / dx;
    if (k <= 0 || k >= 1) return;
    local.x = want;
    local.z = carLocal.z + (local.z - carLocal.z) * k;
    local.y = carLocal.y + (local.y - carLocal.y) * k;
    camera.position.copy(travelGroup.localToWorld(local));
    camera.lookAt(car.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1.0, 0)));
  } catch (e) { /* camera clamp is best effort */ }
}
function updateTravelDrive(dt, t) {
  if (!travelActive) return;
  // travelT is the elapsed drive clock, used only for traffic timing
  // (lane-change signals, honks): it follows the wall clock, not
  // accumulated frame time, because when the tab is throttled the frame
  // delta is clamped to 0.1 s, so accumulating dt made everything crawl
  // while the banner, the car, the traffic and the pedestrians all
  // froze. It never ends the drive: the drive ends on miles, not time.
  travelT = (Date.now() - travelStartWall) / 1000;
  // Fuel: the player's own car burns fuel by the mile (a full tank
  // covers 500 miles, so the 85-mile leg uses 17%). The rental car has
  // its own tank, so the rental drive burns none of his. The gauge drops
  // as the miles pass; an empty tank never stops the car.
  if (!travelRental && travelMiles > 0) {
    const delta = travelDrivenMiles - travelFuelCounted;
    if (delta > 0) { consumeFuelMiles(delta); travelFuelCounted = travelDrivenMiles; }
  }
  // The player drives: gas (W, or the GAS pedal) speeds the car up
  // toward 12 m/s; brake (S, or the BRAKE pedal) slows it to a stop,
  // and holding S past the stop backs the car up to 4 m/s in reverse,
  // so he can back up and turn around. A/D steer the car left/right
  // across the road (D is always screen-right, in both camera views).
  // Letting go settles back to a 3 m/s creep. The road is 720 m long
  // and loops, so the drive never runs out of road: at full speed the
  // car laps it just as the longest leg's miles run out.
  const gas = driveKeys['w'] || driveKeys['arrowup'] || gasPedalDown();
  const brake = driveKeys['s'] || driveKeys['arrowdown'] || drivePedalBrake;
  const steer = ((driveKeys['d'] || driveKeys['arrowright']) ? 1 : 0) - ((driveKeys['a'] || driveKeys['arrowleft']) ? 1 : 0);
  driveSpeed = driveSpeedStep(driveSpeed, gas, brake, dt, DRIVE_MAX_SPEED, DRIVE_REVERSE_MAX, DRIVE_CREEP_SPEED, driveGear);
  updateDriveGearIndicator(driveSpeed, driveGear);
  if (driveCar) closeCarDoors(driveCar); // never hangs open on the road
  // Steering: slide the car across the road, clamped to the driving
  // area so it stays on the asphalt. The car keeps its lane when
  // nobody steers.
  // Joining from a lot, the car starts beside the road (outside
  // the steer clamp) and eases into its lane; it never snaps
  // sideways into the clamp in one frame.
  let wantCarX = driveCarX + steer * DRIVE_STEER_SPEED * dt;
  if (wantCarX > DRIVE_STEER_MAX) wantCarX = Math.max(DRIVE_STEER_MAX, driveCarX - 1.4 * dt);
  if (wantCarX < -DRIVE_STEER_MAX) wantCarX = Math.min(-DRIVE_STEER_MAX, driveCarX + 1.4 * dt);
  const zoomDist = getZoom();
  if (driveCar) {
    // The car never passes through a person or another car, in any
    // direction: forward, reverse or steering sideways. The whole
    // footprint is tested against parked cars, traffic cars and
    // every pedestrian (sidewalk walkers and road crossers alike),
    // in small substeps so a fast frame cannot tunnel through a
    // body. The old nose-only forward test let a crosser who had
    // stepped alongside the car be driven through. When the way is
    // blocked the car stops before the body and goes again once it
    // clears; steering around and reversing away still work, and
    // Skip and Escape always arrive, so it can never soft-lock.
    // Only forward distance actually driven counts toward the miles.
    let fwdMetres = 0;
    const driveHitBoxes = travelParkedBoxes.slice();
    for (const c of travelCars) driveHitBoxes.push({ x0: c.group.position.x - (c.halfW || 0.93) - 0.12, z0: c.group.position.z - (c.halfL || 2.2) - 0.12, x1: c.group.position.x + (c.halfW || 0.93) + 0.12, z1: c.group.position.z + (c.halfL || 2.2) + 0.12 });
    for (const pp of travelPedestrians) driveHitBoxes.push({ x0: pp.x - 0.42, z0: pp.z - 0.42, x1: pp.x + 0.42, z1: pp.z + 0.42 });
    const totalDz = -driveSpeed * dt;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(totalDz), Math.abs(wantCarX - driveCarX)) / 0.12));
    let blocked = false;
    for (let i = 0; i < steps; i++) {
      const curX = driveCar.position.x, curZ = driveCar.position.z;
      const stepX = curX + (wantCarX - driveCarX) / steps;
      let stepZ = curZ + totalDz / steps;
      stepZ = Math.min(10, Math.max(-DRIVE_ROAD_LEN + 10, stepZ));
      const r = resolveLotMove(curX, curZ, Math.PI, stepX, stepZ, Math.PI, driveHitBoxes);
      driveCar.position.x = r.x;
      driveCar.position.z = r.z;
      if (driveSpeed > 0) fwdMetres += Math.max(0, curZ - r.z);
      if (r.hit && r.x === curX && r.z === curZ) { blocked = true; break; }
      if (r.hit && Math.abs(r.z - curZ) < Math.abs(totalDz) / steps - 0.001 && driveSpeed !== 0) { blocked = true; break; }
    }
    driveCarX = driveCar.position.x;
    if (blocked) {
      if (Math.abs(driveSpeed) > 1 && t - travelThudAt > 0.8) {
        travelThudAt = t;
        try { sfxThud(); } catch (e) { /* thud is decoration */ }
      }
      driveSpeed = 0;
    }
    // The road loops: past the far end the car comes back to the
    // start, so a cruise never runs out of road.
    if (driveCar.position.z < -DRIVE_ROAD_LEN + 10.01 && driveSpeed > 0) driveCar.position.z += DRIVE_ROAD_LEN;
    if (fwdMetres > 0) travelDrivenMiles += fwdMetres * travelMilesPerMetre;
    // Nose tips toward the steering direction, so the steer reads.
    // Set the whole Euler, never rotation.y alone: attach() at the
    // lane join decomposes the car matrix into an equivalent Euler
    // (PI, 0, PI), so writing only rotation.y = PI produced
    // (PI, PI, PI), an identity rotation. The car flipped 180
    // degrees entering the lane and travelled rear-first while
    // the speed and gear said forward (user 2026-12-13).
    driveCar.rotation.set(0, Math.PI - steer * 0.12, 0);
    rollCarWheels(driveCar, blocked ? 0 : driveSpeed * dt, steer);
    positionDriveCamera(camera, driveCar, driveView, state.yaw, state.pitch);
    clampDriveCameraToRoad(driveCar);
    if (driveCar.position.z < -42) finishJoinRoad();
  } else {
    camera.position.z -= driveSpeed * dt;
    if (camera.position.z < -DRIVE_ROAD_LEN + 10) camera.position.z += DRIVE_ROAD_LEN;
    if (camera.position.z > 10) camera.position.z = 10;
    if (driveSpeed > 0) travelDrivenMiles += driveSpeed * dt * travelMilesPerMetre;
    camera.position.x = driveCarX;
    camera.position.y = 1.7 + Math.sin(t * 6) * 0.02;
    camera.rotation.order = 'YXZ';
    camera.rotation.y = 0; camera.rotation.x = 0; camera.rotation.z = 0;
  }
  // Traffic moves: oncoming cars rush toward the camera, cars ahead
  // crawl forward. Wrap them so the street never empties. Pedestrians
  // walk the sidewalks in both directions as the car drives past.
  for (const c of travelCars) {
    // Solid traffic: a car holds when a crossing pedestrian is in its
    // path, and when the player's car is ahead in its lane, instead of
    // driving through them. The hold lifts the moment the way clears.
    let blocked = false;
    for (const p of travelCrossers) {
      if (Math.abs(p.x - c.group.position.x) >= 1.2) continue;
      // Measure from the car's front edge, not its centre: a crosser
      // stepping into the lane alongside the car's rear half is behind
      // the centre but still inside the car's body, and the old centre
      // measure let the car drive through them. Brake while the crosser
      // is anywhere from the car's rear to 8 m ahead of its front.
      const front = c.speed >= 0 ? c.group.position.z + 2.1 : c.group.position.z - 2.1;
      const ahead = c.speed >= 0 ? p.z - front : front - p.z;
      if (ahead > -4.2 && ahead < 8) { blocked = true; break; }
    }
    if (!blocked && driveCar) {
      // Brake with clear space, measured edge to edge, not centre to
      // centre: a same-direction car behind a stopped player (the
      // taxi at his rear bumper in the recording) and an oncoming car
      // ahead both hold well clear. Passing in the next lane is fine
      // only with real lateral clearance; a car alongside with less
      // than that holds instead of squeezing through his flank.
      const centreGap = c.oncoming ? driveCar.position.z - c.group.position.z : c.group.position.z - driveCar.position.z;
      const edgeGap = centreGap - ((c.halfL || 2.2) + 2.2);
      const lateralClear = Math.abs(c.group.position.x - driveCarX) >= (c.halfW || 0.93) + 0.93 + 0.35;
      if (!lateralClear && centreGap > 0 && edgeGap < 7) blocked = true;
      if (!lateralClear && Math.abs(centreGap) < (c.halfL || 2.2) + 2.2 + 1) blocked = true; // alongside without clear space: hold
    }
    if (!blocked) { c.group.position.z += c.speed * dt; rollCarWheels(c.group, Math.abs(c.speed) * dt, 0); }
    // Wrap far from the player: a car reappearing at the road start
    // must never spawn on top of a player stopped there.
    if (c.group.position.z > 10 || c.group.position.z < -720) {
      let wrapZ = c.group.position.z > 10 ? -710 : 0;
      if (driveCar && Math.abs(wrapZ - driveCar.position.z) < 45) {
        wrapZ = Math.max(-715, Math.min(5, driveCar.position.z - 180));
        if (Math.abs(wrapZ - driveCar.position.z) < 45) wrapZ = Math.max(-715, Math.min(5, driveCar.position.z + 180));
      }
      c.group.position.z = wrapZ;
      c.group.position.x = c.baseX;
      c.signal = null; c.phase = null;
    }
    // Never touching his car: whatever the braking above decided, a
    // traffic car in his corridor keeps a real gap. The taxi in the
    // 2026-12-13 screenshot sat nose-on his rear bumper; a car that
    // ends up too close behind (or ahead, oncoming) is eased back
    // to a clear gap instead of resting against him.
    if (driveCar && Math.abs(c.group.position.x - driveCarX) < (c.halfW || 0.93) + 0.93 + 0.2) {
      const gapC = c.oncoming ? driveCar.position.z - c.group.position.z : c.group.position.z - driveCar.position.z;
      const gapE = gapC - ((c.halfL || 2.2) + 2.2);
      if (gapC > 0 && gapE < 2.5) {
        const push = 2.5 - gapE;
        c.group.position.z += c.oncoming ? -push : push;
      }
    }
    // Indicators: a car about to change lanes signals first (1.5 s
    // of blinking on the turning side), then drifts across, then
    // drifts back, and the signal goes off. The signalled side
    // matches the drift: the car's left is local +x, so the world
    // drift is the side times cos(rotation.y). A car never drifts
    // out of the road.
    if (!c.signal && travelT >= c.nextSignal) {
      const side = Math.random() < 0.5 ? 'left' : 'right';
      // The drift is capped at 0.5 m, not 0.7: the lanes are 3 m
      // apart and the cars are 1.85 m wide, so a 0.7 m drift let two
      // cars in adjacent lanes overlap. At 0.5 m they stay clear.
      const dx = (side === 'left' ? 1 : -1) * Math.cos(c.group.rotation.y) * 0.5;
      c.signal = side; c.phase = 'signal'; c.phaseUntil = travelT + 1.5;
      c.driftFrom = c.group.position.x; c.driftTo = c.baseX + dx;
    } else if (c.signal) {
      if (c.phase === 'signal' && travelT >= c.phaseUntil) { c.phase = 'drift'; c.phaseUntil = travelT + 1.5; }
      else if (c.phase === 'drift') {
        const k = Math.min(1, 1 - (c.phaseUntil - travelT) / 1.5);
        let driftX = c.driftFrom + (c.driftTo - c.driftFrom) * k;
        // Never drift sideways into the player's car: if he is
        // alongside or close behind/ahead, the drift stops and the
        // car returns to its own lane instead.
        if (driveCar && Math.abs(c.group.position.z - driveCar.position.z) < (c.halfL || 2.2) + 4
          && Math.abs(driftX - driveCarX) < (c.halfW || 0.93) + 0.93 + 0.35) {
          driftX = c.group.position.x;
          c.phase = 'return'; c.phaseUntil = travelT + 1.5; c.driftFrom = c.group.position.x;
        }
        c.group.position.x = driftX;
        if (c.phase === 'drift' && travelT >= c.phaseUntil) { c.phase = 'return'; c.phaseUntil = travelT + 1.5; c.driftFrom = c.group.position.x; }
      } else if (c.phase === 'return') {
        const k = Math.min(1, 1 - (c.phaseUntil - travelT) / 1.5);
        c.group.position.x = c.driftFrom + (c.baseX - c.driftFrom) * k;
        if (travelT >= c.phaseUntil) { c.group.position.x = c.baseX; c.signal = null; c.phase = null; c.nextSignal = travelT + 6 + Math.random() * 8; }
      }
    }
    updateCarSignal(c, t);
    // Honk: the player's car in this car's way, or close ahead of
    // it. Oncoming cars honk at a player in their lane within 30 m;
    // cars ahead honk at a slow player right in front of them within
    // 15 m. The same horn as the player's, quieter and more distant,
    // one honk per car per 10 s, so it stays occasional.
    if (driveCar && travelT >= (c.honkAt || 0)) {
      const pz = driveCar.position.z;
      const gap = c.oncoming ? pz - c.group.position.z : c.group.position.z - pz;
      const range = c.oncoming ? 30 : 15;
      if (gap > 0 && gap < range && Math.abs(c.group.position.x - driveCarX) < 1.8) {
        try { sfxHorn(0.35); } catch (e) { /* horn is decoration */ }
        c.honkAt = travelT + 10;
      }
    }
  }
  // A road crosser waits for traffic instead of walking into a car's
  // flank: the cars brake for a crosser in their path, but a crosser
  // stepping into the lane beside a moving car would still walk
  // through its body. Hold the crosser for this frame when a traffic
  // car is ahead in its walking direction and within 8 m along the
  // road: close enough that it could be alongside by the time the
  // crosser steps into its lane. A crosser already in the path keeps
  // walking (the car's brake holds for it), so the two never wait on
  // each other.
  // People on the road get out of the player's way in good time: a
  // crosser in or near his corridor steps aside briskly, away from
  // the car, long before it arrives. If someone is still in front,
  // the footprint check above stops the car before their body.
  if (driveCar) {
    for (const p of travelCrossers) {
      const aheadZ = driveCar.position.z - p.z;
      if (Math.abs(p.x - driveCarX) < 1.7 && aheadZ > -4 && aheadZ < 16) {
        const away = p.x >= driveCarX ? 1 : -1;
        p.x = Math.max(-6.4, Math.min(6.4, p.x + away * 1.9 * dt));
        if (p.group) p.group.position.x = p.x;
      }
    }
  }
  const heldCrossers = [];
  for (const p of travelCrossers) {
    // Never hold a crosser standing in the player's path: they keep
    // walking clear while his car waits.
    if (driveCar && Math.abs(p.x - driveCarX) < 1.7 && (driveCar.position.z - p.z) > -4 && (driveCar.position.z - p.z) < 16) continue;
    const dir = Math.sin(p.heading) >= 0 ? 1 : -1;
    for (const c of travelCars) {
      if (Math.abs(c.group.position.z - p.z) > 8) continue;
      const dx = c.group.position.x - p.x;
      if (Math.abs(dx) >= 1.2 && dx * dir > 0 && dx * dir < 3.5) { heldCrossers.push([p, p.speed]); p.speed = 0; break; }
    }
  }
  const pedPrev = travelPedestrians.map(p => [p.x, p.z]);
  for (const p of travelPedestrians) updatePedestrian(p, dt);
  if (driveCar) {
    // Nobody walks into the car's body: a step that would land
    // inside its footprint is taken back, so the car and the person
    // never overlap from either side.
    const carRect = { x0: driveCarX - 0.95, z0: driveCar.position.z - 2.15, x1: driveCarX + 0.95, z1: driveCar.position.z + 2.15 };
    travelPedestrians.forEach((p, i) => {
      if (p.x > carRect.x0 - 0.3 && p.x < carRect.x1 + 0.3 && p.z > carRect.z0 - 0.3 && p.z < carRect.z1 + 0.3) {
        const wasInside = pedPrev[i][0] > carRect.x0 - 0.3 && pedPrev[i][0] < carRect.x1 + 0.3 && pedPrev[i][1] > carRect.z0 - 0.3 && pedPrev[i][1] < carRect.z1 + 0.3;
        if (!wasInside) {
          p.x = pedPrev[i][0]; p.z = pedPrev[i][1];
          if (p.group) p.group.position.set(p.x, p.group.position.y, p.z);
        }
      }
    });
  }
  for (const [p, s] of heldCrossers) p.speed = s;
  separateCrowd(travelPedestrians);
  updateChatter(travelChatter, travelPedestrians, travelChatterBubbles, dt, driveCarX, driveCar ? driveCar.position.z : camera.position.z);
  updateDriveBanner();
  // Arrival is by miles, not by time: the drive ends only when the
  // miles actually driven reach the leg's miles.
  if (travelDrivenMiles >= travelMiles) endTravelDrive();
}

// ---------- Trekking (on foot) ----------
// A walkable busy street: the green tiled MAIN ST, sidewalks with shops
// and awnings, trees, parked cars, a traffic jam, and pedestrians
// walking in both directions. The player starts at the south end (z = 30)
// and walks to the gold marker at the north end (z = -45), where the
// bridge approach begins. About 75 metres, a real walk, not a skip.
function buildTrekStreet() {
  if (trekGroup) return trekGroup;
  trekGroup = new THREE.Group();
  trekGroup.visible = false;
  scene.add(trekGroup);
  trekPedObstacles = [];
  // The street cars are solid (the solid-world rule), so each car that
  // actually spawns registers a box here. Parked spawn is random, so
  // the boxes follow the real cars, and the layout always leaves a
  // passable gap (see the parked/jam loops below).
  trekColliders = [];
  const roadTex = hexTileTexture();
  roadTex.repeat.set(3.78, 18);
  const road = new THREE.Mesh(new THREE.PlaneGeometry(17, 85), new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.95 }));
  road.rotation.x = -Math.PI / 2; road.position.set(0, 0.02, -7.5); road.receiveShadow = true; trekGroup.add(road);
  // Sidewalks on both sides.
  for (const x of [-10.5, 10.5]) {
    const walk = new THREE.Mesh(new THREE.PlaneGeometry(4, 85), stdMat({ color: 0x8a8a86, roughness: 1 }));
    walk.rotation.x = -Math.PI / 2; walk.position.set(x, 0.03, -7.5); walk.receiveShadow = true; trekGroup.add(walk);
  }
  // Green bike lanes, MAIN ST, and a crosswalk, like the city street.
  const bikeTex = bikeSymbolTexture();
  for (const x of [-6.9, 6.9]) {
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 85), stdMat({ color: 0x2e7a4a, roughness: 0.95 }));
    lane.rotation.x = -Math.PI / 2; lane.position.set(x, 0.04, -7.5); trekGroup.add(lane);
  }
  for (const x of [-6.9, 6.9]) for (const z of [-30, 10]) {
    const sym = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), new THREE.MeshBasicMaterial({ map: bikeTex, transparent: true, opacity: 0.85, depthWrite: false }));
    sym.rotation.x = -Math.PI / 2; sym.rotation.z = Math.PI / 2; sym.position.set(x, 0.05, z); trekGroup.add(sym);
  }
  const mainTex = mainStTexture();
  const t = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshBasicMaterial({ map: mainTex, transparent: true, opacity: 0.9, depthWrite: false }));
  t.rotation.x = -Math.PI / 2; t.rotation.z = Math.PI / 2; t.position.set(0, 0.05, 0); trekGroup.add(t);
  for (let i = 0; i < 12; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 8.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(-6.9 + i * 1.15, 0.05, -20); trekGroup.add(stripe);
  }
  for (let z = 28; z >= -48; z -= 8) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3), new THREE.MeshBasicMaterial({ color: 0xd8b13a }));
    dash.rotation.x = -Math.PI / 2; dash.position.set(0, 0.04, z); trekGroup.add(dash);
  }
  // White dashed lane dividers between the two lanes each way.
  for (let z = 24; z >= -48; z -= 8) {
    for (const x of [-3, 3]) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 3), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
      dash.rotation.x = -Math.PI / 2; dash.position.set(x, 0.04, z); trekGroup.add(dash);
    }
  }
  // Shops and towers on both sides: low shopfronts with awnings in
  // front, taller varied skyscrapers behind them, so the walked street
  // reads as New York, not one white box repeated. Nothing is placed on
  // the road or the sidewalks (the player walks x -8.2 to 8.2, the
  // BRIDGE marker is at the far end, z -47).
  const shopNames = ['CAFE', 'DELI', 'BAKERY', 'PHARMACY', 'FLOWERS', 'BOOKS', 'PIZZA', 'MARKET'];
  const awnCols = [0xc0392b, 0x2e6fb0, 0x2e7a4a, 0xc07a1a, 0x7a2e5a, 0x3a3a3a, 0xd8b13a, 0x2e6a7a];
  const trekPalette = skyFacadePalette(0.85, false);
  let si = 0;
  for (let z = 22; z >= -44; z -= 11) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.2) continue;
      if (Math.random() < 0.6) {
        // Low shopfront with an awning, varied height and front.
        const sh = 4 + Math.random() * 2;
        const shopMat = trekPalette[Math.floor(Math.random() * trekPalette.length)];
        const shop = new THREE.Mesh(new THREE.BoxGeometry(5, sh, 6), shopMat);
        shop.position.set(side * 15, sh / 2, z); shop.castShadow = true; trekGroup.add(shop);
        const awn = makeShopAwning(awnCols[si % awnCols.length], shopNames[si % shopNames.length]);
        awn.position.set(side * 12.2, 0, z);
        awn.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2;
        trekGroup.add(awn);
        si++;
      } else {
        // A taller tower behind the shopfront line.
        const pick = pickSkyscraper(trekPalette, 10);
        pick.group.position.set(side * (14 + pick.w / 2 + Math.random() * 3), 0, z + (Math.random() * 4 - 2));
        trekGroup.add(pick.group);
      }
    }
  }
  // Parked cars along both curbs, and trees on the sidewalks. Parked
  // parallel to the curb, facing with their side's traffic, at x +-7.9:
  // clear of both driving lanes and beside the buildings, so the lanes
  // stay open. Each parked car is solid: the sedan (len 4.4, wid 1.85)
  // spans z +-2.2 around its slot and x +-0.925 around +-7.9, shrunk
  // 0.1 a side so a shoulder can brush the paint. Even with a car on
  // both curbs the middle of the road stays open.
  const parkCols = [0xc0392b, 0x2e6fb0, 0xd8d8d8, 0x3a3a3a, 0xc07a1a, 0x5a7a3a];
  for (let z = 16; z >= -40; z -= 14) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.35) continue;
      const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
      pc.position.set(side * 7.9, 0, z);
      pc.rotation.y = side > 0 ? Math.PI : 0;
      trekGroup.add(pc);
      addBoxCollider(trekColliders, side * 7.9 - 0.825, z - 2.1, side * 7.9 + 0.825, z + 2.1);
    }
    if (Math.random() < 0.7) {
      const tree = makeStreetTree();
      const tx = (Math.random() < 0.5 ? -1 : 1) * 10.5;
      tree.position.set(tx, 0, z + 5); trekGroup.add(tree);
      trekPedObstacles.push({ minX: tx - 0.55, maxX: tx + 0.55, minZ: z + 5 - 0.55, maxZ: z + 5 + 0.55 });
    }
  }
  // Street lights along the trek: real cobra-head lamps on the
  // sidewalks, alternating sides, so the walked street is lit at night
  // like a real street. The trek is night, so the lamps are on here.
  for (const [lx, lz, lry] of [[9.2, 24, -Math.PI / 2], [-9.2, 8, Math.PI / 2], [9.2, -8, -Math.PI / 2], [-9.2, -24, Math.PI / 2], [9.2, -40, -Math.PI / 2]]) {
    const lamp = makeStreetLight(lry, 0.08);
    lamp.group.position.set(lx, 0, lz); trekGroup.add(lamp.group);
    trekPedObstacles.push({ minX: lx - 0.45, maxX: lx + 0.45, minZ: lz - 0.45, maxZ: lz + 0.45 });
  }
  // Lively again after the widening: the same dressing was pushed
  // further from the road, so the walked street read as empty. Fill
  // the wider sidewalks back in: more trees and lamps, a fuller parked
  // line, benches, bins and hydrants, and a second crosswalk. The
  // driving lanes, the bike lanes, the jam and the crowd are untouched.
  // More trees: a second tree in each slot, on the other sidewalk.
  for (let z = 9; z >= -33; z -= 14) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.3) continue;
      const tree = makeStreetTree();
      tree.position.set(side * 10.5, 0, z); trekGroup.add(tree);
      trekPedObstacles.push({ minX: side * 10.5 - 0.55, maxX: side * 10.5 + 0.55, minZ: z - 0.55, maxZ: z + 0.55 });
    }
  }
  // More lamps, between the first row's lamps.
  for (const [lx, lz, lry] of [[-9.2, 16, Math.PI / 2], [9.2, 0, -Math.PI / 2], [-9.2, -16, Math.PI / 2], [9.2, -32, -Math.PI / 2]]) {
    const lamp = makeStreetLight(lry, 0.08);
    lamp.group.position.set(lx, 0, lz); trekGroup.add(lamp.group);
    trekPedObstacles.push({ minX: lx - 0.45, maxX: lx + 0.45, minZ: lz - 0.45, maxZ: lz + 0.45 });
  }
  // A fuller parked line: a second car in the gaps of the first row.
  for (let z = 9; z >= -33; z -= 14) {
    for (const side of [-1, 1]) {
      if (Math.random() < 0.5) continue;
      const pc = makeStreetCar(parkCols[Math.floor(Math.random() * parkCols.length)]);
      pc.position.set(side * 7.9, 0, z);
      pc.rotation.y = side > 0 ? Math.PI : 0;
      trekGroup.add(pc);
      addBoxCollider(trekColliders, side * 7.9 - 0.825, z - 2.1, side * 7.9 + 0.825, z + 2.1);
    }
  }
  // Benches, bins and hydrants on the sidewalks, behind the crowd lane.
  for (const [bx, bz] of [[11.3, -2], [-11.3, 18]]) {
    const bench = makeStreetBench();
    bench.position.set(bx, 0, bz); trekGroup.add(bench);
    trekPedObstacles.push({ minX: bx - 0.6, maxX: bx + 0.6, minZ: bz - 1.2, maxZ: bz + 1.2 });
  }
  for (const [bx, bz] of [[11.3, 10], [-11.3, -28]]) {
    const bin = makeStreetBin();
    bin.position.set(bx, 0, bz); trekGroup.add(bin);
    trekPedObstacles.push({ minX: bx - 0.65, maxX: bx + 0.65, minZ: bz - 0.65, maxZ: bz + 0.65 });
  }
  for (const [hx, hz] of [[9.4, -12], [-9.4, 26]]) {
    const hyd = makeStreetHydrant();
    hyd.position.set(hx, 0, hz); trekGroup.add(hyd);
    trekPedObstacles.push({ minX: hx - 0.45, maxX: hx + 0.45, minZ: hz - 0.45, maxZ: hz + 0.45 });
  }
  // A second crosswalk near the south end of the street.
  for (let i = 0; i < 12; i++) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 8.4), new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }));
    stripe.rotation.x = -Math.PI / 2; stripe.position.set(-6.9 + i * 1.15, 0.05, 10); trekGroup.add(stripe);
  }
  // The traffic hold-up, here too: a line of cars stopped bumper to
  // bumper in the east lane, horns sounding, blocking the road. The
  // jam is solid as one long block (unrotated sedans at x -4.5: x span
  // -5.425..-3.575, z span +-2.2 each, shrunk 0.1 a side). Worst case,
  // a right-curb parked car beside the jam still leaves the free gap
  // x -3.675..7.075 (10.75 m, 10.05 m after the player's radius), so
  // the player can always slip past beside the jam.
  for (let i = 0; i < 5; i++) {
    const jc = makeStreetCar(parkCols[i % parkCols.length]);
    jc.position.set(-4.5, 0, -8 - i * 2.7);
    trekGroup.add(jc);
    addBoxCollider(trekColliders, -5.325, -8 - i * 2.7 - 2.1, -3.675, -8 - i * 2.7 + 2.1);
  }
  // Pedestrians on the sidewalks, walking in both directions, in pairs
  // and alone, like the reference video, plus small groups standing and
  // chatting. They are the crowd the player treks through.
  const c1 = makeCrowd({ count: 12, lane: { axis: 'z', fixed: -10.5, min: -48, max: 32, outward: -1 } });
  const c2 = makeCrowd({ count: 12, lane: { axis: 'z', fixed: 10.5, min: -48, max: 32, outward: 1 } });
  for (const p of [...c1, ...c2]) { trekGroup.add(p.group); trekPedestrians.push(p); }
  // Standing groups chatting on the sidewalks. Heading PI/2 lines the
  // followers up along the sidewalk.
  for (const [gx, gz] of [[-10.5, -20], [10.5, 10]]) {
    const grp = makePedestrianGroup(2 + (Math.random() < 0.5 ? 1 : 0), { speed: 0, idle: true, heading: Math.PI / 2, lane: { axis: 'z', fixed: gx, min: -48, max: 32 }, x: gx, z: gz });
    for (const p of grp) { trekGroup.add(p.group); trekPedestrians.push(p); }
  }
  createChatterBubbles(trekGroup, trekChatterBubbles);
  // The destination: a pulsing gold marker and a bridge sign at the far end.
  const marker = makeActionMarker('BRIDGE', '#ffd166');
  if (marker) { marker.position.set(trekDestX, 2.2, trekDestZ); trekGroup.add(marker); }
  const bridgeMileBoard = makePostBoard('VERRAZZANO BRIDGE - 1 MILE', '', 12, 1.4, 4.5);
  bridgeMileBoard.position.set(0, 4.5, -47); trekGroup.add(bridgeMileBoard);
  // Object collision for the trek crowd: the trees planted on the
  // walking lane, the lamps, benches, bins and hydrants beside it.
  // Handed to every trek pedestrian, so nobody walks through a tree
  // trunk on the sidewalk.
  attachObstacles(trekPedestrians, trekPedObstacles);
  // Resolve any spawn overlap at build time, before the first frame.
  separateCrowd(trekPedestrians);
  setTimeOfDay(currentTimeMode);
  return trekGroup;
}
// Start a trek: hide the missions, show the street, put the player at
// the south end on foot. No car, no skip - he walks to the gold marker.
function startTrek(toKey, onArrive) {
  const to = TRAVEL_PLACES[toKey];
  // He may pick the trek while seated in a parked car, mid-climb,
  // or with a briefing, dialogue or held key still live. None of
  // that may follow him onto the street: clear it all first, or
  // the seat/drive branch owns the frame and WASD never moves him.
  clearStaleOnFootBlockers();
  buildTrekStreet();
  mission1.visible = false; mission2.visible = false; mission3.visible = false;
  if (travelGroup) travelGroup.visible = false;
  trekGroup.visible = true;
  trekActive = true;
  trekOnArrive = onArrive; trekToKey = toKey;
  applyNewYorkClock(true); // The trek follows the live New York clock.
  camera.position.set(0, 1.7, 30);
  // Sync the stored ground position, or beginPlayerFrame snaps him
  // back to wherever he stood before the trek started.
  try { setPlayerPos(0, 30); } catch (e) { /* ignore */ }
  state.yaw = 0; state.pitch = 0;
  camBounds = { x: [-8.2, 8.2], z: [-48, 32] };
  showActionBanner('TREK ON FOOT - walk to the ' + (to ? to.name : 'destination') + '. No car - walk with the crowd. Reach the gold BRIDGE marker at the end of the street. Hold W or ArrowUp to walk, Shift to run.');
  showTrekGuide();
  updateTrekGuide(0, Math.hypot(trekDestX - 0, trekDestZ - 30));
  toast('Trek on foot - walk the busy street to the gold marker. No car for this leg.');
}
function endTrek() {
  if (!trekActive) return;
  trekActive = false;
  hideChatter(trekChatterBubbles); trekChatter.picks = []; trekChatter.timer = 0;
  if (trekGroup) trekGroup.visible = false;
  hideActionBanner();
  hideTrekGuide();
  if (trekToKey) currentPlaceKey = trekToKey;
  const cb = trekOnArrive; trekOnArrive = null; trekToKey = null;
  if (cb) cb();
}
// The trek update (called from animate): pedestrians walk, the jam
// honks now and then, and reaching the gold marker ends the trek.
function updateTrek(dt, t) {
  if (!trekActive) return;
  for (const p of trekPedestrians) updatePedestrian(p, dt);
  // Walkers step around the player on the trek street, never through
  // him (his own person boxes already keep him out of them).
  separateCrowd(trekPedestrians, getPlayerPos(), dt);
  const tp = getPlayerPos();
  updateChatter(trekChatter, trekPedestrians, trekChatterBubbles, dt, tp ? tp.x : camera.position.x, tp ? tp.z : camera.position.z);
  hornTimer += dt;
  if (hornTimer > 9) { hornTimer = 0; honkHorn(); }
  // Measure from the player's ground position, not the camera: in
  // third person the camera rides ~4 m behind him, so a camera-based
  // check can read 4 m at the marker and never fire (the same class
  // as the round-8 valve proximity bug; playerDist2D falls back to
  // the camera only when no ground position is stored).
  if (playerDist2D(trekDestX, trekDestZ) < 1.2) {
    toast('You reach the bridge approach. The Verrazzano is ahead.');
    endTrek();
    return;
  }
  // Direction guide: point the HUD arrow at the bridge marker and
  // count down the metres. Forward is (-sin yaw, -cos yaw) (see
  // moveDelta in player.js), so the yaw that faces the target is
  // atan2(-dx, -dz); the guide takes the bearing relative to the
  // current facing, wrapped to [-PI, PI].
  const p = getPlayerPos();
  const px = p ? p.x : camera.position.x;
  const pz = p ? p.z : camera.position.z;
  const dx = trekDestX - px, dz = trekDestZ - pz;
  const dist = Math.hypot(dx, dz);
  const targetYaw = Math.atan2(-dx, -dz);
  let rel = targetYaw - state.yaw;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  updateTrekGuide(rel, dist);
}

function reparentCast(name, group, x, z, yaw) {
  const g = modelGroups[name] && modelGroups[name].group;
  if (!g) return;
  if (g.parent) g.parent.remove(g);
  g.position.set(x, 0, z); g.rotation.y = yaw;
  group.add(g);
}
// Fallback guards from the crowd rigs, built only if Caleb's model has
// not landed by Mission 2 (the guards normally clone Caleb in
// addCaleb). The crowd models load at import time on their own files,
// so the yard is never left guard-less by one slow fetch. If neither
// has landed, this does nothing and Caleb's background retries still
// deliver the guards when they land.
function buildFallbackGuards() {
  // The yard must never be short a guard: top the line up to two
  // with walking rigged guards (see ensureGuards).
  ensureGuards();
  // Last resort: if the crowd models never landed, stand Caleb scan
  // clones up so Mission 2 is never soft-locked guard-less. A scan
  // guard glides (no skeleton), but ensureGuards upgrades him to a
  // rigged guard as soon as the crowd arrives.
  for (const [gname, gx, gz] of [['guard1', -3.5, 2], ['guard2', 3.5, 2]]) {
    if (!guardPatrol.some(gp => gp.group && gp.group.name === gname)) buildOneGuard(gname, gx, gz, true);
  }
}
function startMission2() {
  mission1.visible = false; mission2.visible = true; mission3.visible = false;
  // The yard is the only scene that may show here: a stale travel, trek
  // or arrival-lot group left visible would paint its own street over
  // the yard, so hide them explicitly instead of trusting the drive
  // teardown alone.
  if (typeof travelGroup !== 'undefined' && travelGroup) travelGroup.visible = false;
  if (typeof trekGroup !== 'undefined' && trekGroup) trekGroup.visible = false;
  if (typeof arrivalGroup !== 'undefined' && arrivalGroup) arrivalGroup.visible = false;
  // A mission always starts outside the valve room: clear the flag so
  // resetView below uses this mission's bounds, not the valve room's.
  inValveRoom = false;
  state.mission = 2; resetView();
  // Mission 2 always starts with the guards on duty: whatever a
  // free-roam visit to the yard did before this mission began, the
  // line patrols and the key card stays hidden until the bluff.
  guardsDown = false;
  mission2BriefingDone = false;
  try { if (keycardMesh) keycardMesh.visible = false; } catch (e) { /* ignore */ }
  try { for (const m of guardMarkers) m.visible = true; } catch (e) { /* ignore */ }
  // The guards must exist by arrival: if Caleb's model is still in
  // flight, stand in crowd-rig guards so the yard is never empty.
  try { buildFallbackGuards(); } catch (e) { /* guards are best effort */ }
  // Third person on entering the mission, so the player sees himself.
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  // The car pulls into the lot in the yard forecourt. On a drive
  // arrival he starts seated in the parked car and opens the door to
  // step out; any other entry just stands him beside it.
  parkPlayerCar(2);
  // Seating happens below, with the briefing as the get-out callback.
  applyNewYorkClock(true); // Mission 2 follows the live New York clock.
  currentPlaceKey = 'substation';
  try { localStorage.setItem('lastSignalAct2Mission', '2'); } catch (e) { /* private mode */ }
  setAmbient('substation'); // electrical hum and whine inside the yard
  setTension(0.4);
  reparentCast('jade', mission2, -1.6, 5.5, Math.PI);
  reparentCast('caleb', mission2, 1.6, 5.5, Math.PI);
  setObjectives(OBJ2, 0); updateHUD();
  document.getElementById('timerLabel').textContent = 'Logic bomb - trips 8:00 PM';
  document.getElementById('timerVal').textContent = 'armed';
  document.getElementById('timerBar').style.width = '100%';
  // The reason for Mission 2: who called, what is wrong, what is at stake.
  // The briefing waits until the player is on foot: on a drive arrival he
  // starts seated in the parked car, and the "walk up to a guard" objective
  // must never fire while he is still sitting in it (movement and the
  // camera are locked while seated, so the scene looked frozen and the
  // player looked stuck in the car). The briefing runs as the get-out
  // callback; any other entry stands him beside the car and runs it at once.
  const startBriefing = () => {
    showBriefing({
      title: 'Mission 2 - The Grid',
      calledBy: 'Jade Morales and Con Edison - they called you in after the aqueduct.',
      problem: 'A logic bomb is sitting in the SCADA system at the Con Edison substation. The guards at the gate are private security, hired through a shell company - they do not know what they are protecting.',
      stakes: 'At 8 PM the bomb cascades: one substation trips, overloads the next, and takes down the Northeast grid. The whole city goes dark.'
    }, () => {
      showDialogue([
        { who: 'Jade Morales', text: 'Six PM. Con Edison substation, Long Island City. A logic bomb is sitting in the SCADA system. At eight it cascades - one substation trips, overloads the next, and takes down the Northeast grid.' },
        { who: 'Caleb Bishop', text: 'And the guards are not his people. Private security, hired through a shell company. They do not know what they are protecting.' },
        { who: 'Jade Morales', text: 'So we do not fight them. You walk up as a city inspector. I feed you the jargon through your earpiece. Click a guard to start.' }
      ], () => { mission2BriefingDone = true; toast('Walk up to a guard (or click one) - Caleb talks his way in.'); });
    });
  };
  if (!seatIfDrove(2, startBriefing)) { applyDriveSpawn(2); startBriefing(); }
}
// Hide the gold "!" markers over the guards once they stand down.
function hideGuardMarkers() { for (const m of guardMarkers) m.visible = false; }
// Face both guards at the player. The model-space forward differs by
// rig: the Caleb scan faces +Z (faceYaw 0 on its patrol entry), the
// Atlas crowd rigs face -Z (faceYaw PI). The atan2 yaw to the player
// plus the rig's own faceYaw points either rig at him. The target is
// the authoritative ground position (getPlayerPos), not the camera:
// the dialogue callback calls this between frames, when the camera
// still sits behind the avatar from the last render, and aiming at
// the camera turned the guards toward a point behind the player.
// One patrol step for both guards: walk the gate line in x around
// their post, face the walking direction, stride matched to the
// patrol speed so the feet slow at the turnarounds. Called from the
// main frame loop and from the seated-arrival branch (movement
// only there - the bluff trigger stays in the main loop).
function updateGuardPatrol(t, dt) {
  // Line integrity, every frame the yard is shown: the visible
  // figures must be exactly the patrol entries. A guard-named
  // group the patrol does not own (a build that threw after adding
  // its figure, an upgrade that swapped entries mid-flight) would
  // stand frozen at its post forever, so sweep it out; a patrol
  // group that lost its parent goes back in; a short line is
  // topped up. All cheap: the yard has a few dozen children.
  try {
    for (const child of [...mission2.children]) {
      if ((child.name === 'guard1' || child.name === 'guard2') && !guardPatrol.some(gp => gp.group === child)) mission2.remove(child);
    }
    for (const gp of guardPatrol) {
      if (gp.group && gp.group.parent !== mission2) mission2.add(gp.group);
      // Look heal, per frame: a guard built before his Atlas image
      // decoded kept the factory colours, and the heal used to run
      // only inside ensureGuards - if the image decoded after the
      // last ensureGuards call, the uniform never landed.
      if (gp.lookPending && atlasImageReady(gp.lookPending.model)) {
        try { applyLook(gp.group, gp.lookPending.model, gp.lookPending.look); } catch (e) { /* ignore */ }
        gp.lookPending = null;
      }
    }
    if (guardPatrol.length < 2) ensureGuards();
  } catch (e) { /* integrity is best effort; the patrol below still runs */ }
  // Stood down: the line holds its ground. The guards face the
  // player and idle where they stand (crossfade Walk -> Idle once),
  // but the integrity sweep and look heal above have already run -
  // they used to stop entirely at stand-down because the caller
  // gated this whole function on !guardsDown, so a guard whose
  // Atlas image decoded after the bluff kept his factory colours
  // (or an orphan figure stayed) for the rest of the mission.
  if (guardsDown) {
    faceGuardsAtPlayer();
    for (const gp of guardPatrol) {
      if (!gp.person) continue;
      if (!gp.idled && gp.walkAction && gp.idleAction) {
        gp.idled = true;
        try {
          gp.idleAction.reset();
          gp.idleAction.setEffectiveTimeScale(1);
          gp.idleAction.setEffectiveWeight(1);
          gp.idleAction.play();
          gp.walkAction.crossFadeTo(gp.idleAction, 0.4, false);
        } catch (e) { /* animation is best effort */ }
      }
      try { updateRiggedPerson(gp.person, dt); } catch (e) { /* animation is best effort */ }
    }
    return;
  }
  const pp = getPlayerPos();
  for (const gp of guardPatrol) {
    // Yield: a guard whose next patrol step would walk into the
    // player holds his place (the patrol clock shifts, so he resumes
    // from the same spot and pace) while he sidesteps around him.
    // Without the hold, a player chasing the guard along the line
    // gets swept through by the time-driven patrol x, person box or
    // not, because the box only stops the player's own movement.
    if (gp.patrolShift === undefined) gp.patrolShift = 0;
    let phase = (t - gp.patrolShift) * 0.45 + gp.phase;
    let patrolX = gp.baseX + Math.sin(phase) * 1.8;
    let patrolHeld = false;
    if (pp && dt > 0) {
      const vx = 1.8 * 0.45 * Math.cos(phase);
      const zNow = gp.zOff === undefined ? gp.baseZ : gp.zOff;
      if (Math.abs(pp.x - patrolX) < 1.0 && Math.abs(pp.z - zNow) < 0.95 && vx * (pp.x - patrolX) > 0) {
        gp.patrolShift += dt;
        patrolHeld = true;
        phase = (t - gp.patrolShift) * 0.45 + gp.phase;
        patrolX = gp.baseX + Math.sin(phase) * 1.8;
      }
    }
    // Step around the player: a guard whose patrol line runs through
    // the player eases sideways to pass at arm's length instead of
    // walking through him, then eases back onto his line. The
    // sidestep is part of his real velocity below, so his stride
    // and facing follow the step, pace by pace, with no gliding.
    let targetZ = gp.baseZ;
    if (gp.zOff === undefined) gp.zOff = gp.baseZ;
    if (pp && Math.abs(pp.z - gp.zOff) < 0.95 && Math.abs(pp.x - patrolX) < 2.2) {
      // The side is picked from the patrol line, not the current
      // offset, so a player chasing the guard cannot flip the
      // sidestep across his own position mid-pass.
      const side = gp.baseZ >= pp.z ? 1 : -1;
      targetZ = pp.z + side * 0.85;
      targetZ = Math.max(gp.baseZ - 1.6, Math.min(gp.baseZ + 1.6, targetZ));
    }
    const prevZ = gp.zOff;
    const maxZStep = 1.35 * Math.max(0, dt || 0);
    gp.zOff += Math.max(-maxZStep, Math.min(maxZStep, targetZ - gp.zOff));
    gp.group.position.x = patrolX;
    gp.group.position.z = gp.zOff;
    // Hard separation, last word: whatever the patrol and sidestep
    // did this frame, the guard never ends it inside the player.
    // A chasing player can corner the sidestep against its clamp,
    // and the moving box then sweeps over him; stepping the guard
    // back to arm's length keeps the pass a pass, never a merge.
    if (pp) {
      const gx = gp.group.position.x - pp.x, gz = gp.group.position.z - pp.z;
      const gd = Math.hypot(gx, gz);
      if (gd < 0.72) {
        if (gd > 1e-4) {
          gp.group.position.x = pp.x + gx / gd * 0.72;
          gp.group.position.z = pp.z + gz / gd * 0.72;
        } else {
          gp.group.position.z = pp.z + 0.72;
        }
        gp.zOff = gp.group.position.z;
      }
    }
    // Pace by pace: the stride rate follows the actual patrol speed
    // (velocity = 1.8 * 0.45 * cos(phase) m/s along the line, plus
    // any sidestep), so the feet plant with each step and slow to a
    // stop at the turnarounds instead of skating. The Walk clip at
    // timeScale 1 covers about 1.15 m/s, so timeScale is speed over
    // 1.15.
    const speedX = patrolHeld ? 0 : 1.8 * 0.45 * Math.cos(phase);
    const speedZ = dt > 0 ? (gp.zOff - prevZ) / dt : 0;
    const speed = Math.hypot(speedX, speedZ);
    // Turn smoothly at the ends of the line instead of snapping 180
    // degrees in one frame: step the yaw toward its target. While
    // sidestepping he faces his real direction of travel.
    const targetYaw = (speed > 0.05 ? Math.atan2(speedX, speedZ) : (speedX >= 0 ? Math.PI / 2 : -Math.PI / 2)) + (gp.faceYaw || 0);
    if (gp.yaw === undefined) gp.yaw = targetYaw;
    let dy = targetYaw - gp.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    const maxStep = 3.2 * Math.max(0, dt || 0);
    gp.yaw += Math.max(-maxStep, Math.min(maxStep, dy));
    gp.group.rotation.set(0, gp.yaw, 0);
    // Rigged guards carry their own walk mixer.
    if (gp.person) {
      if (gp.walkAction) gp.walkAction.timeScale = Math.min(1.3, speed / 1.15);
      try { updateRiggedPerson(gp.person, dt); } catch (e) { /* animation is best effort */ }
    }
  }
  for (const m of guardMarkers) {
    const s = 1.15 + Math.sin(t * 4) * 0.18;
    m.scale.set(s, s, 1);
    m.material.opacity = 0.85 + Math.sin(t * 4) * 0.15;
  }
}
function faceGuardsAtPlayer() {
  const pp = getPlayerPos();
  const tx = pp ? pp.x : camera.position.x;
  const tz = pp ? pp.z : camera.position.z;
  for (const gp of guardPatrol) {
    const dx = tx - gp.group.position.x;
    const dz = tz - gp.group.position.z;
    // Full rotation set, not .y alone: a cloned guard group's Euler
    // can sit in the gimbal-flipped form (-PI, 0, -PI), where a .y
    // write produces an effective yaw of PI - yaw and the guard
    // faces exactly away from the player (see placeHuman).
    if (dx * dx + dz * dz > 0.04) gp.group.rotation.set(0, Math.atan2(dx, dz) + (gp.faceYaw || 0), 0);
  }
}
function guardDialogue() {
  if (guardsDown) { toast('The guards have stood down. The SCADA terminal is yours.'); return; }
  // The bluff belongs to Mission 2: the yard can be visited during
  // Mission 1 (a map drive shows it through restoreMissionScene),
  // and a guard click there must not stand the line down early -
  // guardsDown is never reset, so an early stand-down left both
  // guards frozen at their posts for the whole of Mission 2.
  if (state.mission !== 2) { toast('Private security. They watch the gate and say nothing.'); return; }
  // The bluff is an on-foot conversation: a guard click while the
  // player is still seated in the parked car (or while another
  // dialogue is already up) must not start it. The seated click
  // used to fire the whole bluff before the briefing, standing
  // the line down before the player ever saw it patrol - the live
  // check then found both guards frozen at their posts for the
  // rest of the mission. The walk-up trigger already waits for
  // the player to be on foot with no dialogue up; clicks now do
  // the same.
  if (parkedSeatActive) { toast('Get out of the car first - the guards are watching the gate.'); return; }
  if (!document.getElementById('dialogue').classList.contains('hidden')) return;
  // The bluff is the briefing's next step: a guard click during the
  // briefing card (dialogue not up yet) must not jump the queue and
  // stand the line down before the player knows why he is here.
  if (!mission2BriefingDone) { toast('Start the briefing first - then walk up to a guard.'); return; }
  if (state.trust >= 6) {
    showDialogue([
      { who: 'Caleb Bishop', text: 'Afternoon, gentlemen. City inspector. We have a work order on feeder line B - harmonic distortion on the bus. I need five minutes at the terminal.' },
      { who: 'Jade (earpiece)', text: 'Say it again, slower. Harmonic distortion. Bus differential. They are nodding. Keep going.' },
      { who: 'Guard 1', text: '...We were told it was a routine contract. Just watch the door, they said.' },
      { who: 'Caleb Bishop', text: 'I believe you. But you were protecting something that was going to hurt people. Help us, and you are part of the fix.' },
      { who: 'Guard 1', text: 'What do you need?' },
      { who: 'Caleb Bishop', text: 'Names. Numbers. Who hired you. And the key card - the terminal needs it.' }
    ], () => {
      guardsDown = true; hideGuardMarkers(); keycardMesh.visible = true; if (window._keycardHit) window._keycardHit.visible = true; trust(1, 'Caleb talked them down');
      // The guards turn to face the player they just stood down for,
      // so the white key card on guard 1's front belt is in plain
      // sight (he patrolled facing sideways, card hidden behind his
      // arm - the live check could not find it on either belt). The
      // per-frame block keeps them facing him after this. The line
      // is topped up and swept first, so exactly the two patrol
      // figures stand in the yard at the stand-down moment.
      try { ensureGuards(); } catch (e) { /* guards are best effort */ }
      faceGuardsAtPlayer();
      // The guard hands over the substation gate key with the key card.
      giveKey('substation', 'substation key');
      state.inventory.push('Substation key'); updateHUD();
      setObjectives(OBJ2, 1);
      toast('The guards stood down. Guard 1 handed you the substation key. Click the white key card on the guard\u2019s belt, then the red log book on the desk.');
    });
  } else {
    showDialogue([
      { who: 'Caleb Bishop', text: 'City inspector - I need to see the terminal.' },
      { who: 'Guard 1', text: 'Credentials? Work order number? You do not sound like an inspector.' },
      { who: 'Jade Morales', text: 'He is not ready for this. Plan B - I slip in through the side gate while they are watching him. It is slower, and it costs us goodwill.' }
    ], () => {
      guardsDown = true; hideGuardMarkers(); keycardMesh.visible = true; if (window._keycardHit) window._keycardHit.visible = true; trust(-1, 'the bluff failed'); integrity('Power', -5);
      // Same turn-to-face as the bluff-success path: the key card on
      // guard 1's front belt must be visible either way. The line is
      // topped up and swept first, same as the success path.
      try { ensureGuards(); } catch (e) { /* guards are best effort */ }
      faceGuardsAtPlayer();
      // Jade slipped in and took the substation gate key from the guard
      // post on her way through, so the player has it either way.
      giveKey('substation', 'substation key');
      state.inventory.push('Substation key'); updateHUD();
      setObjectives(OBJ2, 1);
      toast('Jade slipped in through the side gate and left you the substation key. Click the white key card, then the red log book.');
    });
  }
}
function renderScada() {
  for (const f of ['A', 'B', 'C']) {
    document.getElementById('feed' + f).style.width = feeders[f] + '%';
    document.getElementById('feed' + f + 'Val').textContent = feeders[f];
  }
  const total = feeders.A + feeders.B + feeders.C;
  const ok = total === 100 && feeders.A <= 60 && feeders.B <= 60 && feeders.C <= 60;
  document.getElementById('scadaStatus').textContent = ok
    ? 'Load balanced - total 100, no feeder over 60. Disarm it.'
    : 'Total ' + total + ' (need 100), no feeder over 60. Bomb: ' + bombTime + 's.';
  document.getElementById('bombVal').textContent = bombTime;
}
function openScadaModal() {
  if (!hasKeycard) { toast('The SCADA terminal needs the key card first - it is on the guard\u2019s belt.'); return; }
  if (!hasPassphrase) { toast('Two-factor: the terminal also needs a passphrase. It is in the maintenance log - the red book on the desk.'); return; }
  // Every open starts from the same off-target load, like the bomb
  // timer restarting at 90: a half-finished reroute never carries
  // over, and the puzzle is never already solved on entry.
  feeders.A = FEEDER_START.A; feeders.B = FEEDER_START.B; feeders.C = FEEDER_START.C;
  bombTime = 90;
  scadaQteDone = false;
  document.getElementById('scadaModal').classList.remove('hidden');
  renderScada();
  setTension(0.7); // the countdown is tense: score rises, heartbeat starts
  if (bombInterval) clearInterval(bombInterval);
  bombInterval = setInterval(() => {
    bombTime--;
    renderScada();
    if (bombTime <= 10 && bombTime > 0) { try { sfxTick(); } catch (e) { /* ignore */ } } // final-seconds beeps
    document.getElementById('timerVal').textContent = bombTime + 's to cascade';
    document.getElementById('timerBar').style.width = (bombTime / 90 * 100) + '%';
    if (bombTime <= 0) {
      clearInterval(bombInterval); bombInterval = null;
      document.getElementById('scadaModal').classList.add('hidden');
      bombGoesOff();
    }
  }, 1000);
  // Surge quick-time, once per open: twenty seconds in, the load spikes.
  // A well-timed press steadies the feeders (+5 seconds); a miss just
  // continues the reroute - never a fail state, never blocks the puzzle.
  setTimeout(() => {
    try {
      if (scadaQteDone || !bombInterval) return;
      if (document.getElementById('scadaModal').classList.contains('hidden')) return;
      scadaQteDone = true;
      runQTE({
        label: 'SURGE SPIKE!',
        sub: 'The load is spiking - press SPACE or tap here now to steady the feeders.',
        key: ' ', windowMs: 2500,
        onHit: () => { bombTime = Math.min(90, bombTime + 5); renderScada(); toast('Steady hands - +5 seconds on the bomb.'); },
        onMiss: () => { toast('The surge passes - keep rerouting.'); }
      });
    } catch (e) { /* the QTE must never break the puzzle */ }
  }, 20000);
}
document.querySelectorAll('#scadaModal button[data-f]').forEach(b => {
  b.onclick = () => {
    const f = b.dataset.f, d = parseInt(b.dataset.d, 10);
    feeders[f] = Math.max(0, Math.min(100, feeders[f] + d));
    renderScada();
  };
});
document.getElementById('scadaSubmit').onclick = () => {
  const total = feeders.A + feeders.B + feeders.C;
  if (total === 100 && feeders.A <= 60 && feeders.B <= 60 && feeders.C <= 60) {
    clearInterval(bombInterval); bombInterval = null;
    document.getElementById('scadaModal').classList.add('hidden');
    document.getElementById('timerVal').textContent = 'disarmed';
    document.getElementById('timerBar').style.width = '0%';
    state.bombDisarmed = true; integrity('Power', 15);
    try { sfxPowerRestored(); setTension(0.3); } catch (e) { /* ignore */ }
    manifestoMesh.visible = true; if (window._manifestoHit) window._manifestoHit.visible = true; setObjectives(OBJ2, 3);
    showDialogue([
      { who: 'Jade Morales', text: 'Load rerouted. The bomb has nothing to cascade into. It is dead.' },
      { who: 'Caleb Bishop', text: 'You used your own words as the passphrase. "Trust the system, but verify the people." He has been reading your old reports.' },
      { who: 'Jade Morales', text: 'My ideas about transparency - twisted into sabotage. There is something pinned to the wall. Click it.' }
    ], () => toast('Click the white manifesto paper on the control-room wall.'));
  } else {
    document.getElementById('scadaStatus').textContent = 'Not balanced yet - total must be 100, no feeder over 60. Keep going.';
  }
};
document.getElementById('scadaClose').onclick = () => {
  if (bombInterval) { clearInterval(bombInterval); bombInterval = null; }
  document.getElementById('scadaModal').classList.add('hidden');
  try { setTension(0.4); } catch (e) { /* ignore */ }
  toast('The bomb is still counting down in the terminal. Open it again to finish the job.');
};
function bombGoesOff() {
  integrity('Power', -25); integrity('Comms', -10);
  try { sfxBoom(); setTension(0.8); } catch (e) { /* ignore */ }
  document.getElementById('timerVal').textContent = 'cascaded';
  document.getElementById('timerBar').style.width = '0%';
  manifestoMesh.visible = true; if (window._manifestoHit) window._manifestoHit.visible = true; setObjectives(OBJ2, 3);
  showDialogue([
    { who: 'System', text: '8:00 PM. The cascade trips. A partial blackout rolls across Queens - hospitals switch to generators, the streets go dark. The game goes on, but the city is darker, and the finale will be harder.' },
    { who: 'Jade Morales', text: 'We were too slow. We still finish this - and there is something pinned to the wall. Click it.' }
  ], () => toast('Click the white manifesto paper on the control-room wall.'));
}

// ---------- Mission 3: The Verrazzano (night) ----------
let chargeMeshes = [], derrickGlow;
function buildMission3() {
  scene.background = new THREE.Color(0x05070a);
  // Night sky + city glow far below.
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(200, 60), new THREE.MeshBasicMaterial({ color: 0x05070a }));
  sky.position.set(0, 20, -60); mission3.add(sky);
  for (let i = 0; i < 60; i++) {
    const star = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.15), new THREE.MeshBasicMaterial({ color: 0xdfeaff }));
    star.position.set((Math.random() - 0.5) * 120, 12 + Math.random() * 30, -50 - Math.random() * 20); mission3.add(star);
  }
  const cityGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: GLOW_TEX, color: 0xffc978, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  cityGlow.scale.set(80, 18, 1); cityGlow.position.set(0, -2, -40); mission3.add(cityGlow);
  // Bridge deck + railings + two towers.
  box(mission3, 4, 0.5, 34, 0x2a2f33, 0, -0.25, -2, null, { roughness: 0.9 });
  for (const sx of [-1.9, 1.9]) {
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 34, 8), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.4 }));
    rail.rotation.x = Math.PI / 2; rail.position.set(sx, 1.1, -2); mission3.add(rail);
    for (let z = -18; z <= 14; z += 4) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.1, 8), stdMat({ color: 0x6a747a, metalness: 0.8, roughness: 0.4 }));
      post.position.set(sx, 0.55, z); mission3.add(post);
    }
  }
  for (const tz of [-10, 6]) {
    box(mission3, 1.2, 14, 1.2, 0x3a4046, -1.6, 7, tz, null, { roughness: 0.8, metalness: 0.3 });
    box(mission3, 1.2, 14, 1.2, 0x3a4046, 1.6, 7, tz, null, { roughness: 0.8, metalness: 0.3 });
    box(mission3, 4.6, 1, 1.2, 0x3a4046, 0, 13.5, tz, null, { roughness: 0.8, metalness: 0.3 });
    // The tower legs are solid: their inner corners intrude 0.2 m into
    // the 2.4 m walkable deck, so the player would clip through them
    // without a collider. The gap between each pair of legs stays 2 m
    // wide, so the walk north and south stays open. The catwalk
    // climb path threads the same gap between the legs (see
    // catwalkDesiredX), so the legs never strand the climb either.
    addBoxCollider(mission3Colliders, -2.2, tz - 0.6, -1.0, tz + 0.6);
    addBoxCollider(mission3Colliders, 1.0, tz - 0.6, 2.2, tz + 0.6);
  }
  // Main cable: a catenary curve between the towers, as a tube.
  const cableCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.6, 13.5, -10), new THREE.Vector3(-1.6, 6, -2),
    new THREE.Vector3(-1.6, 4.5, 2), new THREE.Vector3(-1.6, 6, 6),
    new THREE.Vector3(-1.6, 13.5, 6)
  ]);
  const cable = new THREE.Mesh(new THREE.TubeGeometry(cableCurve, 40, 0.12, 8), stdMat({ color: 0x22262a, metalness: 0.7, roughness: 0.5 }));
  mission3.add(cable);
  // Maintenance catwalk along the right side, with a GAP cut out (z -5 to -2).
  for (let z = 12; z >= -14; z -= 1.2) {
    if (z <= -2 && z >= -5) continue; // the gap: a section cut away, ten feet across
    const plank = box(mission3, 0.9, 0.06, 1.1, 0x5a4632, 1.2, 0.6, z, z === 12 ? 'catwalk' : null, { roughness: 1 });
    if (z !== 12) plank.userData.clickable = true, plank.name = 'catwalk';
  }
  // The gap warning is a small board on posts at the east rail, clear
  // of the catwalk (planks span x 0.75 to 1.65) and of the camera
  // centre. The old floating sprite sat in the middle of the deck at
  // head height and hid the characters behind it.
  const gapSign = makePostBoard('GAP - 10 FT', '', 0.9, 0.32, 1.25);
  gapSign.name = 'gapSign';
  gapSign.position.set(1.85, 1.25, -1.9); mission3.add(gapSign);
  // Four shaped charges on the cables, red and blinking.
  for (const cz of [-8, -4, 0, 4]) {
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.35), new THREE.MeshStandardMaterial({ color: 0x3a0a0a, emissive: 0xff2222, emissiveIntensity: 1.6, roughness: 0.4 }));
    ch.position.set(-1.6, 5.2, cz); ch.name = 'charge'; ch.userData.clickable = true; mission3.add(ch); chargeMeshes.push(ch);
    const chHit = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    chHit.position.set(-1.6, 5.2, cz); chHit.name = 'charge'; chHit.userData.clickable = true; mission3.add(chHit); chargeMeshes.push(chHit);
  }
  // Thin invisible click slab just above the catwalk planks, so clicking the
  // walkway anywhere advances the climb. (The planks were never in the
  // Mission 3 raycast targets, so 45 clicks on them did nothing.) The slab
  // sits low (y 0.55-0.75) so it does not block clicks on the characters.
  const catHit = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.2, 26), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
  catHit.position.set(1.2, 0.65, -1); catHit.name = 'catwalk'; catHit.userData.clickable = true; mission3.add(catHit);
  window._catwalkHit = catHit;
  window._catwalkPlanks = [];
  mission3.traverse(o => { if (o.name === 'catwalk' && o !== catHit) window._catwalkPlanks.push(o); });
  // Derrick's detonator, on the deck beside him (small dark box, red button).
  const det = box(mission3, 0.25, 0.12, 0.18, 0x1a1a1a, 0.5, 0.06, -6.5, 'detonator', { roughness: 0.4 });
  det.visible = false; window._detonator = det;
  blobShadow(mission3, 0, -6, 0.9, 0.9, 0.55);
  blobShadow(mission3, 1.2, 4, 0.9, 0.9, 0.55);
  // Deck-chase obstacles: cable spools that roll back and forth across the
  // deck while the player runs to the catwalk. Hidden until the chase starts.
  for (const [lane, phase, speed] of [[-6, 0, 0.7], [-2, 1.4, 0.9], [2, 2.6, 0.8], [6, 3.8, 1.0], [10, 5.0, 0.75]]) {
    const spool = new THREE.Mesh(
      new THREE.CylinderGeometry(0.35, 0.35, 0.5, 14),
      new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9, metalness: 0.1 })
    );
    spool.rotation.x = Math.PI / 2; // axle along z, so it rolls in x
    spool.position.set(0, 0.35, lane);
    spool.castShadow = true;
    spool.visible = false;
    mission3.add(spool);
    chaseSpools.push({ mesh: spool, z: lane, phase, speed });
  }
  // Parking lot by a small garden beside the bridge approach, east of
  // the deck: the player's car has a marked space at the bridge. The P
  // sign faces west, at the player standing on the deck.
  buildParkingLot(mission3, PARKING[3].cx, PARKING[3].cz, PARKING[3].carX, -Math.PI / 2);
  buildBridgeGarden(mission3);
  // The area sign names this part of New York on arrival: a real board
  // on posts, not floating text.
  const m3Board = makePostBoard('VERRAZZANO-NARROWS BRIDGE', '', 7, 1.6, 3.4);
  m3Board.name = 'areaSign'; m3Board.userData.areaName = 'VERRAZZANO-NARROWS BRIDGE';
  m3Board.position.set(0, 3.4, 8); mission3.add(m3Board);
}
function startMission3() {
  mission1.visible = false; mission2.visible = false; mission3.visible = true;
  // A mission always starts outside the valve room: clear the flag so
  // resetView below uses this mission's bounds, not the valve room's.
  inValveRoom = false;
  state.mission = 3; state.climbStep = 0; state.gapDone = false;
  try { catwalkClimb = null; catwalkTargets = null; catwalkStartZ = null; catwalkGroundY = 0; climbHolding = false; catwalkDownHeld = false; gapQteDone = false; } catch (e) { /* declared below */ }
  resetView();
  // Third person on entering the mission, so the player sees himself.
  try { setThirdPerson(true); } catch (e) { /* camera is best effort */ }
  // The car is parked in the lot by the garden at the bridge approach.
  parkPlayerCar(3);
  applyDriveSpawn(3);
  applyNewYorkClock(true); // Mission 3 follows the live New York clock.
  currentPlaceKey = 'bridge';
  try { localStorage.setItem('lastSignalAct2Mission', '3'); } catch (e) { /* private mode */ }
  reparentCast('jade', mission3, 0.4, 8, Math.PI);
  reparentCast('caleb', mission3, 1.2, 9, Math.PI);
  // The bridge lighting follows the live New York clock above: at
  // night the sun goes down, the moon takes over, the city windows glow.
  setAmbient('bridge'); // night wind on the bridge, city hum far below
  setTension(0.55);
  setObjectives(OBJ3, 0); updateHUD();
  document.getElementById('timerLabel').textContent = 'Detonator - 48 hr demand';
  document.getElementById('timerVal').textContent = 'live-streaming';
  document.getElementById('timerBar').style.width = '100%';
  // The reason for Mission 3: who called, what is wrong, what is at stake.
  // You get here on foot - the trek through the busy street is the last
  // stretch to the bridge.
  showBriefing({
    title: 'Mission 3 - The Bridge',
    calledBy: 'Jade Morales - she called you the moment the substation was safe.',
    problem: 'Derrick Shaw is on the Verrazzano Bridge with four shaped charges on the main cables, live-streaming a 48-hour demand for a full public audit of city infrastructure.',
    stakes: 'Not enough to drop the bridge - enough to close it for months and cut the city in half. And if his demand is ignored, he detonates. You have to reach him across the deck, on foot.'
  }, () => {
  showDialogue([
    { who: 'Jade Morales', text: 'Eleven-thirty PM. Verrazzano-Narrows Bridge, upper deck. Derrick Shaw is up there with four shaped charges on the main cables - not enough to drop the bridge, enough to close it for months.' },
    { who: 'Caleb Bishop', text: 'And he is live-streaming. Full public audit of all city infrastructure in forty-eight hours, or he detonates.' },
    { who: 'Jade Morales', text: 'My dad welded this bridge. We climb the maintenance catwalk. Press and hold the catwalk planks to climb - and mind the gap.' }
  ], () => { startDeckChase(); });
  });
}

// ---------- Act II action: the deck chase and the physical catwalk climb ----------
// Security is coming across the bridge deck. The player runs (WASD) from
// the south end to the catwalk, dodging cable spools that roll back and
// forth. A hit costs 1 Trust and staggers briefly - never a fail state.
// Reaching the catwalk, or the 40 second window running out (the guards
// lose you in the dark), ends the chase and the climb begins.
let chaseActive = false, chaseTime = 0, chaseInvuln = 0;
const chaseSpools = [];
function startDeckChase() {
  try {
    chaseActive = true; chaseTime = 0; chaseInvuln = 0;
    for (const s of chaseSpools) s.mesh.visible = true;
    showActionBanner('RUN! Security is coming - run the deck to the catwalk and dodge the rolling spools. WASD to move.');
    toast('Run to the catwalk - dodge the rolling spools.');
  } catch (e) { chaseActive = false; toast('Click the catwalk planks to climb toward the upper deck.'); }
}
function completeDeckChase(auto) {
  if (!chaseActive) return;
  chaseActive = false;
  hideActionBanner();
  try { for (const s of chaseSpools) s.mesh.visible = false; } catch (e) { /* ignore */ }
  if (auto) toast('The guards lose you in the dark. The catwalk is ahead.');
  else toast('You reach the catwalk. Press and hold the planks to climb - keep holding until the bar fills.');
}
function updateDeckChase(dt) {
  if (!chaseActive) return;
  try {
    chaseTime += dt;
    if (chaseInvuln > 0) chaseInvuln -= dt;
    const t = Date.now() / 1000;
    for (const s of chaseSpools) {
      s.mesh.position.x = Math.sin(t * s.speed + s.phase) * 1.4;
      s.mesh.rotation.z += dt * s.speed * 2;
      if (chaseInvuln <= 0 && Math.abs(s.mesh.position.x - camera.position.x) < 0.55 && Math.abs(s.z - camera.position.z) < 0.55) {
        chaseInvuln = 2;
        trust(-1, 'a rolling spool clipped you');
        flashScreen('rgba(255,40,30,0.35)');
        try { sfxThud(); } catch (e) { /* ignore */ }
      }
    }
    const dist = Math.max(0, camera.position.z - (-2));
    try { showActionBanner('RUN! Reach the catwalk - ' + Math.ceil(dist) + ' m to go. Dodge the rolling spools.'); } catch (e) { /* ignore */ }
    if (camera.position.z <= -2 || chaseTime > 40) completeDeckChase(chaseTime > 40);
  } catch (e) { completeDeckChase(true); }
}
// The catwalk climb is visible work, not a camera jump: each hold
// pulls the player along the planks toward the gap, plank by plank,
// hands and feet alternating (the Act III ladder pose), and releasing
// the hold rests him where he is because the path follows the hold
// bar. Three holds still land on the same three dialogue beats, and
// the third ends on the last plank south of the gap (z -1.2), where
// the Caleb freeze choice begins. Targets are thirds of the distance
// from wherever the climb starts, so the chase ending near the gap
// and a click from the south end both climb forward, never backward
// by teleport.
let climbHolding = false, gapQteDone = false, gapActive = false;
let catwalkClimb = null; // { progress, auto, dir, fromX, fromZ, fromY, toZ, dirX, dirZ, rung }
let catwalkTargets = null; // the three z targets for this climb
let catwalkStartZ = null; // where the climb began, the foot of the descent
let catwalkDownHeld = false; // CLIMB DOWN touch button held
let catwalkDownBtn = null;
function catwalkDownBtnGet() {
  if (catwalkDownBtn) return catwalkDownBtn;
  const b = document.createElement('button');
  b.id = 'catwalkDownBtn'; b.type = 'button'; b.textContent = 'CLIMB DOWN (hold)';
  b.style.cssText = 'position:fixed;right:16px;bottom:110px;z-index:40;display:none;background:#ffd166;color:#111;border:0;border-radius:10px;padding:14px 20px;font-size:17px;font-weight:700;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,0.4);';
  b.addEventListener('pointerdown', e => { e.preventDefault(); catwalkDownHeld = true; });
  b.addEventListener('pointerup', () => { catwalkDownHeld = false; });
  b.addEventListener('pointercancel', () => { catwalkDownHeld = false; });
  b.addEventListener('pointerleave', () => { catwalkDownHeld = false; });
  document.body.appendChild(b);
  catwalkDownBtn = b;
  return b;
}
function hideCatwalkDownBtn() { try { catwalkDownBtnGet().style.display = 'none'; } catch (e) { /* ignore */ } catwalkDownHeld = false; }
function updateCatwalkDownBtn() {
  const show = state.mission === 3 && !climbHolding
    && state.climbStep >= 1 && state.climbStep <= 2
    && document.getElementById('dialogue').classList.contains('hidden');
  catwalkDownBtnGet().style.display = show ? '' : 'none';
  if (!show) catwalkDownHeld = false;
}
// Climb back down one step, plank by plank: hold S, the down arrow, or
// the CLIMB DOWN button. Release rests him gripping the planks; hold
// again to keep descending. Only between climb steps (before the gap
// choice), and only from the planks themselves, never dragged across
// the deck from far away.
function beginCatwalkDescend() {
  if (state.mission !== 3 || climbHolding || catwalkClimb) return false;
  if (state.climbStep < 1 || state.climbStep > 2 || !catwalkTargets) return false;
  if (!document.getElementById('dialogue').classList.contains('hidden')) return false;
  const pp = getPlayerPos() || { x: camera.position.x, z: camera.position.z };
  const hereZ = catwalkTargets[state.climbStep - 1];
  if (Math.abs(pp.z - hereZ) > 1.5 || pp.x < 0.2) return false;
  const toZ = state.climbStep === 1 ? (catwalkStartZ !== null ? catwalkStartZ : hereZ + 3) : catwalkTargets[state.climbStep - 2];
  const dx = catwalkDesiredX(toZ) - pp.x, dz = toZ - pp.z;
  const len = Math.hypot(dx, dz) || 1;
  catwalkClimb = {
    progress: 0, auto: false, dir: -1,
    fromX: pp.x, fromZ: pp.z, fromY: catwalkGroundY || 0,
    toZ, dirX: dx / len, dirZ: dz / len, rung: state.climbStep * 4
  };
  try { beginClimbCamera(); } catch (e) { /* camera is best effort */ }
  toast('Climbing back down - keep holding S, the down arrow, or CLIMB DOWN. Release to rest.');
  return true;
}
function finishCatwalkDescend() {
  if (!catwalkClimb) return;
  catwalkClimb.progress = 1;
  const pos = catwalkPathPos(catwalkClimb);
  camera.position.x = pos.x; camera.position.z = pos.z;
  try { setPlayerPos(pos.x, pos.z); } catch (e) { /* ignore */ }
  catwalkGroundY = pos.y;
  catwalkClimb = null;
  state.climbStep = Math.max(0, state.climbStep - 1);
  try { endClimbCamera(); } catch (e) { /* ignore */ }
  toast(state.climbStep === 0
    ? 'Back on the deck. Press and hold the catwalk planks to climb again.'
    : 'Down one step. Press and hold the planks to climb, hold S or CLIMB DOWN to keep descending.');
}
let catwalkGroundY = 0; // feet height: 0 on deck, 0.63 on the planks
let catwalkBones = null;
function catwalkDesiredX(z) {
  // The lane the climb follows at each z: west of Jade and Caleb at
  // the south end, through the gap between the tower legs at z 6
  // (the legs span x 1.0 to 2.2, over the planks), then east onto
  // the planks themselves for the run to the gap.
  if (z >= 8.2) return -0.65;
  if (z >= 6.9) return -0.65 + (8.2 - z) / 1.3 * 1.2;
  if (z >= 5.1) return 0.55;
  if (z >= 4.0) return 0.55 + (5.1 - z) / 1.1 * 0.65;
  return 1.2;
}
function catwalkPathPos(c) {
  const p = Math.max(0, Math.min(1, c.progress));
  const planks = Math.max(1, Math.round(Math.abs(c.toZ - c.fromZ) / 1.2));
  const pf = p * planks;
  const plank = Math.min(planks - 1, Math.floor(pf));
  const frac = p >= 1 ? 1 : pf - plank;
  // Each plank is a pull and a rest: most of the step happens in the
  // first part of its slice, then he holds on before the next pull.
  const stepT = Math.min(1, frac * 1.15);
  const ease = stepT * stepT * (3 - 2 * stepT);
  const zp = p >= 1 ? 1 : (plank + ease) / planks;
  const z = c.fromZ + (c.toZ - c.fromZ) * zp;
  const xT = Math.min(1, p / 0.25);
  const xEase = xT * xT * (3 - 2 * xT);
  const x = c.fromX + (catwalkDesiredX(z) - c.fromX) * xEase;
  // Feet on the planks (top y 0.63) only while over them; on the
  // deck lane west of them he stays at deck level, stepping up as
  // he moves east onto the catwalk.
  const plankY = x > 0.75 ? 0.63 : 0;
  let y = c.fromY + (plankY - c.fromY) * xEase;
  if (p > 0 && p < 1 && y > 0.1) y += Math.abs(Math.sin(pf * Math.PI)) * 0.05;
  c.rung = plank + state.climbStep * 4;
  return { x, y, z, rung: c.rung };
}
function catwalkBonesGet() {
  if (catwalkBones) return catwalkBones;
  const rig = getAvatar();
  if (!rig) return null;
  const m = {};
  rig.traverse(o => { if (o.name) m[o.name] = o; });
  catwalkBones = m;
  return m;
}
function catwalkPose(rung) {
  // Hand over hand, foot over foot, on top of the mixer pose (the
  // Act III ladder pose): the reaching arm and the opposite stepping
  // leg alternate every plank. The mixer re-sets the bones every
  // frame, so the deltas never accumulate.
  const bones = catwalkBonesGet();
  if (!bones) return;
  const deg = THREE.MathUtils.degToRad;
  const delta = (name, d) => {
    const bone = bones[name];
    if (!bone) return;
    const dq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), deg(d));
    bone.quaternion.multiply(dq);
  };
  if (rung % 2 === 0) {
    delta('ShoulderL', 70); delta('LowerArmL', -30);
    delta('ShoulderR', 30); delta('LowerArmR', -25);
    delta('UpperLegR', 60); delta('LowerLegR', -70);
    delta('UpperLegL', 15); delta('LowerLegL', -20);
  } else {
    delta('ShoulderR', 70); delta('LowerArmR', -30);
    delta('ShoulderL', 30); delta('LowerArmL', -25);
    delta('UpperLegL', 60); delta('LowerLegL', -70);
    delta('UpperLegR', 15); delta('LowerLegR', -20);
  }
  delta('Torso', 8); delta('Head', -6);
  // Re-seat the sneakers on the posed feet (same math as player.js
  // updateSneakers; the bind constants are copied because
  // avatarSneakers is private to player.js).
  const rig = getAvatar();
  if (!rig) return;
  const bind = {
    FootL: { bone: [0.205, 0.016, -0.180], pos: [0.207, 0.12, -0.129], group: 'sneakerL' },
    FootR: { bone: [-0.108, 0.016, -0.180], pos: [-0.110, 0.12, -0.129], group: 'sneakerR' },
  };
  const v = new THREE.Vector3();
  for (const name of ['FootL', 'FootR']) {
    const b = bind[name];
    const bone = bones[name];
    let grp = null;
    rig.traverse(o => { if (o.name === b.group) grp = o; });
    if (!bone || !grp) continue;
    bone.getWorldPosition(v);
    rig.worldToLocal(v);
    grp.position.set(
      b.pos[0] + (v.x - b.bone[0]),
      b.pos[1] + (v.y - b.bone[1]) * 0.75,
      b.pos[2] + (v.z - b.bone[2])
    );
  }
}
function beginCatwalkClimb() {
  const pp = getPlayerPos() || { x: camera.position.x, z: camera.position.z };
  if (!catwalkTargets || state.climbStep === 0) {
    const startZ = pp.z;
    catwalkStartZ = startZ;
    catwalkTargets = [1, 2, 3].map(i => startZ + (-1.2 - startZ) * i / 3);
  }
  const toZ = catwalkTargets[state.climbStep];
  const dx = catwalkDesiredX(toZ) - pp.x, dz = toZ - pp.z;
  const len = Math.hypot(dx, dz) || 1;
  catwalkClimb = {
    progress: 0, auto: false, dir: 1,
    fromX: pp.x, fromZ: pp.z, fromY: catwalkGroundY || 0,
    toZ, dirX: dx / len, dirZ: dz / len, rung: state.climbStep * 4
  };
  return catwalkClimb;
}
function climbStep(startHeld) {
  if (state.climbStep >= 3) { gapChoice(); return; }
  if (climbHolding) return;
  // Climbing up from a resting descent: drop the descent where he
  // grips the planks and pull up from there.
  if (catwalkClimb && catwalkClimb.dir < 0) { catwalkClimb = null; try { endClimbCamera(); } catch (e) { /* ignore */ } }
  climbHolding = true;
  beginCatwalkClimb();
  try { beginClimbCamera(); } catch (e) { /* camera is best effort */ }
  try {
    const ok = runHoldQTE({
      label: 'CLIMB - HAND OVER HAND',
      sub: 'Press and hold here - or keep holding the planks - to pull yourself up the catwalk. Release to rest, hold to climb. Between steps, hold S or CLIMB DOWN to climb back down.',
      holdMs: 2200, windowMs: 10000, startHeld: !!startHeld,
      onProgress: (progress) => {
        // Releasing rests him gripping the planks: the bar drains,
        // but his body never slides back down the path. Holding
        // again refills the bar to where he rests, then pulls on.
        if (catwalkClimb) catwalkClimb.progress = Math.max(catwalkClimb.progress, progress);
      },
      onDone: (done) => {
        climbHolding = false;
        if (done) advanceClimb();
        else {
          // A slip rests him on the planks where he reached; the
          // next hold pulls from there to the same target. No jump
          // back, no lost step.
          if (catwalkClimb) {
            const pos = catwalkPathPos(catwalkClimb);
            camera.position.x = pos.x; camera.position.z = pos.z;
            try { setPlayerPos(pos.x, pos.z); } catch (e) { /* ignore */ }
            catwalkGroundY = pos.y;
            catwalkClimb = null;
          }
          try { endClimbCamera(); } catch (e) { /* ignore */ }
          toast('You slip and rest on the planks - press and hold the catwalk planks, or hold SPACE, to climb again.');
        }
      }
    });
    // No prompt could run: the climb still happens on screen, timed
    // by the frame loop instead of the hold bar.
    if (!ok && catwalkClimb) catwalkClimb.auto = true;
  } catch (e) { if (catwalkClimb) catwalkClimb.auto = true; }
}
function advanceClimb() {
  if (catwalkClimb) {
    catwalkClimb.progress = 1;
    const pos = catwalkPathPos(catwalkClimb);
    camera.position.x = pos.x; camera.position.z = pos.z;
    try { setPlayerPos(pos.x, pos.z); } catch (e) { /* ignore */ }
    catwalkGroundY = pos.y;
    catwalkClimb = null;
  }
  try { endClimbCamera(); } catch (e) { /* ignore */ }
  state.climbStep++;
  const lines = [
    'The wind hits the catwalk sideways. The whole bridge sways under your feet. Caleb grips the safety cable with both hands.',
    'Halfway up. The city glitters far below. Caleb is breathing hard - he hates heights, and he told you so three times already.',
    'The catwalk ends. A section has been cut away - ten feet of nothing, with the city a hundred feet below. Caleb freezes.'
  ];
  showDialogue([{ who: 'System', text: lines[state.climbStep - 1] }], () => {
    if (state.climbStep === 3) { setObjectives(OBJ3, 1); gapChoice(); }
    else toast('Press and hold the catwalk planks to keep climbing - or hold S, the down arrow, or CLIMB DOWN to climb back down.');
  });
}
function gapChoice() {
  if (state.gapDone) return;
  state.gapDone = true;
  gapActive = true; // Caleb freezes: heartbeat and score stay tense
  if (gapQteDone) { gapChoiceDialogue(); return; }
  gapQteDone = true;
  try {
    const ok = runQTE({
      label: 'CALEB FREEZES!',
      sub: 'Press SPACE or tap here now to steady him before he falls back.',
      key: ' ', windowMs: 2500,
      onHit: () => { trust(1, 'steady hands at the gap'); gapChoiceDialogue(); },
      onMiss: () => { gapChoiceDialogue(); }
    });
    if (!ok) gapChoiceDialogue();
  } catch (e) { gapChoiceDialogue(); }
}
function gapChoiceDialogue() {
  showDialogue([
    { who: 'Caleb Bishop', text: 'That is not there. That is not a catwalk. That is a - a thing that is not there. I cannot move.' },
    { who: 'Jade Morales', text: 'Caleb. Look at me. When I was a kid, my dad took me up here. I was terrified. And he said: "Jade, the bridge does not care if you are scared. It is going to hold you anyway. That is what it is for."', choices: [
      { label: '\u201CBridges are trust you can see. I trust you.\u201D (Trust +2)', effect: () => { trust(2, 'you trusted Caleb at the gap'); state.bridgePath = 'best'; } },
      { label: '\u201CYou do not have to do this. Go back.\u201D (Caleb retreats)', effect: () => { trust(1, 'you let him choose'); state.bridgePath = 'solo'; integrity('Power', -5); } },
      { label: '\u201CMove, Bishop. Now.\u201D (Trust -1)', effect: () => { trust(-1, 'you ordered him across'); state.bridgePath = 'strained'; } }
    ] },
    { who: 'Caleb Bishop', text: 'You know what you said? About bridges being trust you can see? ... I see you.' }
  ], () => {
    gapActive = false; // the gap is crossed: the tension eases
    setObjectives(OBJ3, 2);
    if (state.bridgePath === 'solo') toast('Caleb stays behind. Jade goes on alone - the final sequence is harder.');
    else toast('Caleb jumps the gap. Together, then. Click Derrick Shaw to face him.');
  });
}
function confrontation() {
  if (state.derrickDown) return;
  // Mark resolved at entry, not in the callback: a second canvas tap while
  // the dialogue is open used to restart the whole confrontation.
  state.derrickDown = true;
  showDialogue([
    { who: 'Derrick Shaw', text: 'Jade. You look well.' },
    { who: 'Jade Morales', text: 'You look like a terrorist.' },
    { who: 'Derrick Shaw', text: 'I prefer "infrastructure activist." I testified. Six times. I brought evidence. I brought experts. I brought my daughter\u2019s medical records. And nothing changed.' },
    { who: 'Jade Morales', text: 'So you became the thing you hated. A system that does not listen.' },
    { who: 'Derrick Shaw', text: 'The system does not want to listen! You cannot fix something that does not want to be fixed! You have to break it!' },
    { who: 'Jade Morales', text: 'And what about the people on this bridge? The people who use this system every day? Blowing it up will not bring her back. It will just create more grief. More cracks. More people like you.' },
    { who: 'Jade Morales', text: 'I have everything. The 2022 audit. The cracked supports. The cover-up. The names. Witnesses. People who saw what happens when the system fails. This time I am not alone.' },
    { who: 'Derrick Shaw', text: '...What do I do?' },
    { who: 'Jade Morales', text: 'You put down the detonator. You come with us. And you tell your story. Not with bombs. With words.' }
  ], () => {
    // Turn the charges off. Guard for emissive: the hit boxes in
    // chargeMeshes use MeshBasicMaterial, which has no emissive - the old
    // unguarded loop threw on the first hit box and the ending never ran.
    for (const ch of chargeMeshes) { if (ch.material.emissive) { ch.material.emissiveIntensity = 0; ch.material.emissive.set(0x111111); } }
    window._detonator.visible = true;
    integrity('Transit', 10); integrity('Comms', 10);
    state.evidence.push('Derrick Shaw surrendered');
    setObjectives(OBJ3, 4);
    showDialogue([
      { who: 'System', text: 'Long silence. The wind howls. Derrick looks at Jade. At Caleb. At the city below. He puts down the detonator.' },
      { who: 'Derrick Shaw', text: 'My daughter died because no one listened.' },
      { who: 'Jade Morales', text: 'I know. And I am sorry. But repair is a moral act. We fix it - the right way.' }
    ], endAct2);
  });
}
function endAct2() {
  try {
    localStorage.setItem('lastSignalAct2', JSON.stringify({
      trust: state.trust, integrity: state.integrity, evidence: state.evidence,
      waterChoice: state.waterChoice || 'none', bombDisarmed: state.bombDisarmed, bridgePath: state.bridgePath
    }));
  } catch (e) { /* private mode */ }
  missionsDone[3] = true;
  // Mission pay: finishing Mission 3 earns $22,000 (once only).
  try { grantPayout('act2m3'); } catch (e) { /* economy is optional */ }
  const el = document.getElementById('endCard');
  el.classList.remove('hidden');
  const pathText = { best: 'Caleb crossed the gap with you - the best-ending path is open.', solo: 'Caleb stayed behind - Jade faced Derrick alone.', strained: 'Caleb crossed, but the trust is strained.', undecided: '' }[state.bridgePath];
  document.getElementById('endSummary').innerHTML =
    `<p>Act II complete - the aqueduct holds, the substation ${state.bombDisarmed ? 'bomb is disarmed' : 'suffered a partial blackout'}, and Derrick Shaw put down the detonator on the Verrazzano.</p>` +
    `<p><strong>Water choice:</strong> ${state.waterChoice || 'none'} line got full pressure. <strong>Bridge:</strong> ${pathText}</p>` +
    `<p><strong>Evidence:</strong> ${state.evidence.length ? state.evidence.join(' · ') : 'none yet'}</p>` +
    `<p>Trust: ${state.trust} / 10 &nbsp;•&nbsp; System Integrity - Transit ${state.integrity.Transit}, Water ${state.integrity.Water}, Power ${state.integrity.Power}, Comms ${state.integrity.Comms}</p>` +
    `<p>Next: Act III - The Human Signal (courtroom, ambush, press conference). Press "Begin Act III" below to continue.</p>`;
  if (window.__lsActManager) window.__lsActManager.setEndCardButtons('act2');
}

// Pause / resume for a home visit: freeze the render loop and input
// WITHOUT disposing the scene (stopAct() disposes it, so it is only for
// act transitions). The valve sabotage timer and the bomb timer are
// stopped so they do not run while the player is away; reopening the
// valve modal or the SCADA terminal restarts them.
export function pauseAct() {
  actActive = false;
  try { hideNyClock(); } catch (e) { /* the clock chip is optional */ }
  if (actRaf) { try { cancelAnimationFrame(actRaf); } catch (e) { /* ignore */ } actRaf = 0; }
  try { valveOpen = false; } catch (e) { /* ignore */ }
  try { if (typeof bombInterval !== 'undefined' && bombInterval) { clearInterval(bombInterval); bombInterval = null; } } catch (e) { /* ignore */ }
  try { document.getElementById('dialogue').classList.add('hidden'); } catch (e) { /* ignore */ }
  try { document.getElementById('valveModal').classList.add('hidden'); } catch (e) { /* ignore */ }
  try { document.getElementById('scadaModal').classList.add('hidden'); } catch (e) { /* ignore */ }
}
export function resumeAct() {
  if (actActive) return;
  actActive = true;
  try { showNyClock(); applyNewYorkClock(false); } catch (e) { /* clock is best effort */ }
  try { showMapButton(); } catch (e) { /* button is best effort */ }
  animate();
}

// Stop this act cleanly so the next act can load on the same page: halt
// the animate loop and the puzzle timers, silence speech, hide any open
// dialogue or modal, and dispose this act's scene (the shared renderer
// in core.js is never disposed).
export function stopAct() {
  actActive = false;
  try { hideNyClock(); } catch (e) { /* the clock chip is optional */ }
  dlgToken++; // a pending auto-advance must not fire after the act stops
  if (dlgTimer) { clearTimeout(dlgTimer); dlgTimer = null; }
  try { hideTakeRentalButton(); } catch (e) { /* button is optional */ }
  try { hideMapButton(); } catch (e) { /* button is optional */ }
  if (actRaf) { try { cancelAnimationFrame(actRaf); } catch (e) { /* ignore */ } actRaf = 0; }
  try { if (typeof valveTimer !== 'undefined' && valveTimer) { clearInterval(valveTimer); valveTimer = null; } } catch (e) { /* ignore */ }
  try { if (typeof getOutCbTimer !== 'undefined' && getOutCbTimer) { clearTimeout(getOutCbTimer); getOutCbTimer = null; } } catch (e) { /* ignore */ }
  try { if (typeof bombInterval !== 'undefined' && bombInterval) { clearInterval(bombInterval); bombInterval = null; } } catch (e) { /* ignore */ }
  try { stopSpeaking(); } catch (e) { /* ignore */ }
  try { document.getElementById('dialogue').classList.add('hidden'); } catch (e) { /* ignore */ }
  try { document.getElementById('valveModal').classList.add('hidden'); } catch (e) { /* ignore */ }
  try { document.getElementById('scadaModal').classList.add('hidden'); } catch (e) { /* ignore */ }
  try { disposeScene(scene); } catch (e) { /* ignore */ }
}

// ---------- Click to inspect ----------
// Debug hook for live testing: window.__ls2.state / .interact / .openValveModal.
window.__ls2 = { state, interact, openValveModal, openScadaModal, openCityMap };
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
let lastTapAt = 0;
function handleTap(clientX, clientY) {
  mouse.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  // The parked car door is always clickable, even while a briefing or a
  // dialogue is open: the player is seated in the car and the door is
  // how he gets out. A tap on the door opens it; anything else is
  // ignored while reading, as before.
  // While driving (out of the lot, into the lot, or on the road) a tap
  // on the car is not a get-out: the door only opens from a parked
  // seat on foot. The deliberate Get out button still works in a lot.
  if (parkedSeatActive && parkedSeat && parkedSeat.doorHit && !lotExitActive && !lotEntryActive && !travelActive) {
    const doorHits = ray.intersectObject(parkedSeat.doorHit, false);
    if (doorHits.length) { interact('carDoor'); return; }
    // A tap anywhere on the parked car also opens the door: from the
    // seated view the door sits on one side of the car, and a tap
    // dead-centre on the car must not miss it entirely.
    if (parkedSeat.car) {
      const carHits = ray.intersectObject(parkedSeat.car, true);
      if (carHits.length) { interact('carDoor'); return; }
    }
  }
  // While a dialogue or a modal is open the player is reading or choosing:
  // canvas taps must not re-trigger an interaction and reset the queue.
  if (!document.getElementById('dialogue').classList.contains('hidden')) return;
  if (!document.getElementById('valveModal').classList.contains('hidden')) return;
  if (!document.getElementById('scadaModal').classList.contains('hidden')) return;
  const targets = [];
  if (state.mission === 1) targets.push(...Object.values(window._valveMeshes || {}), window._device1, window._device1Hit, window._stationDoor, window._stationDoorHit, ...stationDoorHandleParts, window._stationKey, window._stationKeyHit, window._stationKeyLabel, window._rentalCarHit);
  if (state.mission === 2) targets.push(keycardMesh, window._keycardHit, logbookMesh, window._logbookHit, scadaMesh, manifestoMesh, window._manifestoHit);
  if (state.mission === 3) targets.push(...chargeMeshes, window._catwalkHit, ...(window._catwalkPlanks || []));
  const sceneHits = ray.intersectObjects(targets.filter(t => t && t.visible !== false), false);
  if (sceneHits.length) { interact(sceneHits[0].object.name); return; }
  const humanHits = ray.intersectObjects(humanGroups.filter(g => g.visible && g.parent && g.parent.visible), true);
  if (humanHits.length) {
    // Resolve the clicked character by walking up to the human group itself.
    // (The old walk-up stopped at the mission group, whose name is empty,
    // so clicks on Jade/Caleb/guards/Derrick silently did nothing.)
    let name = null, p = humanHits[0].object;
    while (p) {
      if (humanGroups.indexOf(p) !== -1) { name = p.name; break; }
      p = p.parent;
    }
    interact(name || humanHits[0].object.name);
  }
}
canvas.addEventListener('click', e => {
  if (!actActive) return;
  if (dragMoved > 10) { dragMoved = 0; return; }
  dragMoved = 0;
  if (Date.now() - lastTapAt < 400) return; // already handled by pointerup
  lastTapAt = Date.now();
  handleTap(e.clientX, e.clientY);
});
// Pointerup fallback: some harnesses and touch inputs deliver press/release
// without a click event on the canvas. A tap (not a drag) is a click here.
canvas.addEventListener('pointerup', e => {
  if (!actActive) return;
  // A drag must never become a tap: stamp lastTapAt when rejecting, or
  // the click event that follows every pointerup sees dragMoved reset
  // to 0 and fires handleTap at the release point - inside the valve
  // room that phantom tap hit the station door and threw the player
  // out mid-drag.
  if (dragMoved > 10) { dragMoved = 0; lastTapAt = Date.now(); return; }
  dragMoved = 0;
  if (Date.now() - lastTapAt < 400) return;
  lastTapAt = Date.now();
  handleTap(e.clientX, e.clientY);
});
// Press-and-hold on the catwalk starts the climb with the same finger.
// On a phone the natural gesture is to press the planks and keep
// holding, but the old code only started the hold on the *next* press,
// after the tap that opened the prompt - so a hold on the planks did
// nothing visible and the climb looked broken. A quick tap (<350 ms)
// still goes through the normal click path above; a drag still looks
// around (movement over 10 px cancels the timer); the chase and any
// open dialogue block it, as they block taps.
let catwalkHoldTimer = 0, catwalkHoldX = 0, catwalkHoldY = 0;
canvas.addEventListener('pointerdown', e => {
  if (!actActive || state.mission !== 3 || chaseActive || climbHolding || state.climbStep >= 3) return;
  if (!document.getElementById('dialogue').classList.contains('hidden')) return;
  if (!document.getElementById('valveModal').classList.contains('hidden')) return;
  if (!document.getElementById('scadaModal').classList.contains('hidden')) return;
  mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(mouse, camera);
  const hits = ray.intersectObjects([window._catwalkHit, ...(window._catwalkPlanks || [])].filter(t => t && t.visible !== false), false);
  if (!hits.length) return;
  catwalkHoldX = e.clientX; catwalkHoldY = e.clientY;
  clearTimeout(catwalkHoldTimer);
  catwalkHoldTimer = setTimeout(() => {
    catwalkHoldTimer = 0;
    if (document.getElementById('dialogue').classList.contains('hidden')) climbStep(true);
  }, 350);
});
canvas.addEventListener('pointermove', e => {
  if (!catwalkHoldTimer) return;
  if (Math.abs(e.clientX - catwalkHoldX) + Math.abs(e.clientY - catwalkHoldY) > 10) { clearTimeout(catwalkHoldTimer); catwalkHoldTimer = 0; }
});
canvas.addEventListener('pointerup', () => { if (catwalkHoldTimer) { clearTimeout(catwalkHoldTimer); catwalkHoldTimer = 0; } });
canvas.addEventListener('pointercancel', () => { if (catwalkHoldTimer) { clearTimeout(catwalkHoldTimer); catwalkHoldTimer = 0; } });
// Distance from the PLAYER (his ground position) to a point. Click
// handlers run outside the animate loop, where camera.position is
// the render camera - up to 4 m behind him in third person - so
// measuring from the camera would refuse clicks while he stands at
// the target. The avatar mesh is not used either: in first person
// the avatar is hidden and its position is never updated, so it
// stays where third person last left it (near the station door, say)
// and a gate measured from it passed from the back wall of the
// valve room, 5 m away. getPlayerPos is the ground position the
// movement code itself uses, kept current in both camera modes.
function playerDist2D(x, z) {
  const p = getPlayerPos();
  if (p) return dist2D(p.x, p.z, x, z);
  return dist2D(camera.position.x, camera.position.z, x, z);
}
// Collect the SCADA key card from guard 1's belt. One helper for
// every path that can take it - clicking the card itself, its hit
// box, or either guard after stand-down - so the chain can never
// soft-block on pixel-hunting a small card (on the live check the
// card could not be found or clicked on either belt and the SCADA
// reroute was never reached).
function collectKeycard() {
  if (hasKeycard || !keycardMesh || !keycardMesh.visible) return;
  hasKeycard = true; keycardMesh.visible = false; if (window._keycardHit) window._keycardHit.visible = false;
  state.inventory.push('SCADA key card'); updateHUD();
  setObjectives(OBJ2, 2);
  toast('Key card collected. Now the red log book on the desk - the passphrase is in it.');
}
function interact(name) {
  if (!name) return;
  // The parked car door: open it and step outside. This is how the
  // player gets out of the car at any destination he drove to.
  if (name === 'carDoor') { getOutOfParkedCar(); return; }
  if (name === 'rentalCar') { startRentalDrive(); return; }
  if (name === 'valveHospital' || name === 'valveResidential' || name === 'valveIndustrial') {
    // The valves are inside the valve room: the puzzle only opens once the
    // player has walked in through the station door to reach them.
    if (!inValveRoom) { toast('The valves are inside the valve room - enter through the station door.'); return; }
    openValveModal(); return;
  }
  if (name === 'digitalPanel') { toast('Digital control - sabotaged. It overcorrects every valve you set. The physical valves still work.'); return; }
  if (name === 'stationKey' || name === 'stationKeyLabel') {
    // The station key, on its hook beside the door. Picking it up
    // unlocks the station door. Walking up to it also picks it up
    // (see the animate loop), so a missed click is not a dead end.
    if (hasKey('station')) { toast('You already have the station key.'); return; }
    // The click target is generous, so a click from across the yard
    // would otherwise pick the key up from metres away: he has to
    // walk to the hook beside the door.
    if (playerDist2D(1.5, -0.6) > 2.0) {
      toast('The station key is on the hook beside the door - walk over to it.');
      return;
    }
    giveKey('station', 'station key');
    // Keys live in localStorage (player.js), not in the HUD
    // inventory, so a pickup never showed anywhere the player could
    // check - on the live check the door opened "with no key in
    // inventory" because the walk-up pickup had already fired.
    state.inventory.push('Station key'); updateHUD();
    toast('Picked up the station key. The station door is unlocked.');
    sfxRepair();
    try { if (window._stationKey) window._stationKey.visible = false; } catch (e) { /* ignore */ }
    try { if (window._stationKeyHit) window._stationKeyHit.visible = false; } catch (e) { /* ignore */ }
    try { if (window._stationKeyLabel) window._stationKeyLabel.visible = false; } catch (e) { /* ignore */ }
    try { if (window._stationKeyMarker) window._stationKeyMarker.visible = false; } catch (e) { /* ignore */ }
    return;
  }
  if (name === 'stationDoor') {
    // One door, two sides: from inside the valve room the same slab
    // opens without the key; from outside it needs the mission to have
    // started and the station key on its hook beside the door.
    if (inValveRoom) {
      // Exit stays key-free, but he still has to be at the door: the
      // click target is generous enough to reach from the back wall.
      // 1.8 m, the walk-up radius: the old 3.5 m covered most of this
      // small room (the gauges and the east stairs both sit inside
      // it), so "far" clicks still exited on the live check. The
      // refusal is loud and explicit so a far click can never read
      // as a silent exit.
      if (playerDist2D(0, -0.68) > 1.8) {
        toast('Too far - walk to the door.');
        sfxThud();
        return;
      }
      tryStationDoor('inside'); return;
    }
    // Before the mission starts the door stays shut: he takes the rental
    // car to the facility first. The briefing starts after that drive.
    if (!mission1Started) {
      toast('Take the rental car to the water facility first - it costs 0.05 ZAMA and is waiting by the platform.');
      return;
    }
    // The station door is locked: it needs the station key, which is
    // on the hook beside the door. Without the key the door shows it
    // is locked instead of opening.
    if (!hasKey('station')) {
      toast('Locked - needs the station key. It is on the hook beside the door.');
      sfxThud();
      return;
    }
    // The door's click target is generous: a click from across the
    // yard would otherwise swing it open and put him inside without
    // ever walking to it. He has to be at the door.
    if (playerDist2D(0, -0.68) > 1.8) {
      toast('The station door is just ahead - walk to it and use the key.');
      return;
    }
    tryStationDoor('outside'); return;
  }
  if (name === 'device1' && window._device1.visible) {
    state.inventory.push('RESET device (aqueduct)'); state.evidence.push('RESET device + fingerprint: Derrick Shaw');
    updateHUD(); setObjectives(OBJ1, 5);
    missionsDone[1] = true;
    // Mission pay: finishing Mission 1 earns $12,000 (once only).
    try { grantPayout('act2m1'); } catch (e) { /* economy is optional */ }
    showDialogue([
      { who: 'Jade Morales', text: 'Same label. RESET. Same hand-soldered board, same MTA capacitors. And a partial fingerprint on the casing.' },
      { who: 'Caleb Bishop', text: 'Running it now... Derrick Shaw. Former Deputy Director of City Planning. The Architect has a name.' },
      { who: 'Jade Morales', text: 'He was my mentor. And he is waiting for someone to prove him wrong. Next: the substation. The grid is next.' }
    ], () => beginTravel('reservoir', 'substation', startMission2));
    return;
  }
  if (name === 'jade') { toast('Jade Morales - former MTA signal engineer. She designed the 4 line, and she knows every relay in the city.'); return; }
  if (name === 'caleb') { toast('Caleb Bishop, NYPD Transit. Young, earnest - and getting better at this.'); return; }
  if (name === 'guard1' || name === 'guard2') {
    // After stand-down, tapping either guard hands over the key card:
    // the card rides on guard 1, but the bluff can trigger at either
    // guard and nothing said which belt to search - the live check
    // clicked around both guards and never collected it. A guard is
    // a big, easy target on a phone; the card hunt must not block.
    if (guardsDown && !hasKeycard) { collectKeycard(); return; }
    guardDialogue(); return;
  }
  if (name === 'keycard' && keycardMesh.visible) { collectKeycard(); return; }
  if (name === 'logbook') {
    if (hasPassphrase) { toast('You already have the passphrase - "Trust the system, but verify the people." The terminal is waiting.'); return; }
    hasPassphrase = true; state.inventory.push('Passphrase'); state.evidence.push('Passphrase: Jade\u2019s own words'); updateHUD();
    showDialogue([
      { who: 'Jade Morales', text: 'The maintenance logs. An entry I wrote years ago: "Trust the system, but verify the people." That is the passphrase.' },
      { who: 'Caleb Bishop', text: 'He used your own words against you.' },
      { who: 'Jade Morales', text: 'He has been reading my old reports. My ideas, twisted into sabotage. The terminal will take the key card and the passphrase now.' }
    ], () => { setObjectives(OBJ2, 2); toast('Click the SCADA terminal to reroute the load.'); });
    return;
  }
  if (name === 'scada') { openScadaModal(); return; }
  if (name === 'camera') { toast('Security camera - it watches the yard. The guards are the way in, not the fence.'); return; }
  if (name === 'controlDoor') {
    // The control-room door is locked: it needs the substation key,
    // which the guards hand over when they stand down. Without it the
    // door shows it is locked; with it, the room is open.
    if (!hasKey('substation')) {
      toast('Locked - needs the substation key. The guards at the gate have it.');
      sfxThud();
      return;
    }
    toast('Control room - unlocked with the substation key. The SCADA terminal is on the desk outside. The manifesto is pinned inside, on the wall.'); return;
  }
  if (name === 'manifesto' && manifestoMesh.visible) {
    state.evidence.push('Manifesto addressed to Jade');
    missionsDone[2] = true;
    // Mission pay: finishing Mission 2 earns $18,000 (once only).
    try { grantPayout('act2m2'); } catch (e) { /* economy is optional */ }
    showDialogue([
      { who: 'Jade Morales', text: '"You saw the cracks. You spoke. No one listened. So I will make them listen. - D.S." It is addressed to me, by name.' },
      { who: 'Caleb Bishop', text: 'He is not hiding. He is waiting. The bridge is next - the Verrazzano, tonight.' },
      { who: 'Jade Morales', text: 'Then we go to the bridge.' }
    ], () => beginTravel('substation', 'bridge', startMission3));
    return;
  }
  if (name === 'catwalk') { climbStep(); return; }
  if (name === 'charge') { toast('Shaped charge, wired to the main cable. Four of them. Do not touch it - Derrick holds the detonator.'); return; }
  if (name === 'derrick') { confrontation(); return; }
  if (name === 'detonator') { toast('The detonator - on the deck now, not in his hand. The bridge is safe.'); return; }
}

// ---------- Animate ----------
document.getElementById('cinemaBtn').onclick = () => {
  document.getElementById('letterboxTop').classList.toggle('hidden');
  document.getElementById('letterboxBottom').classList.toggle('hidden');
};
// ---------- Wall colliders (see player.js) ----------
// One list per walkable area, filled by the builders below. The animate
// loop resolves movement against the list for the current view, so the
// player stops at walls and slides along them instead of walking
// through. Outer walls that sit beyond the view bounds need no box:
// the bounds clamp already stops the player before he reaches them.
// Doorways are left open in the wall lists; a shut door blocks its own
// doorway with the slab box below until it swings open.
// The station door slab (hinge at x -0.6, slab 1.2 wide, 0.15 thick at
// z -0.68): it blocks the lobby doorway while shut. Entry is by the
// walk-up trigger (1.8 m), which fires before the player reaches the
// slab, so the closed door never traps him outside.
const STATION_DOOR_BOX = { x0: -0.6, z0: -0.8, x1: 0.6, z1: -0.55 };
let mission1Colliders = [];
let mission2Colliders = [];
let mission3Colliders = [];
let valveRoomColliders = [];
let trekColliders = [];
// People are solid to the player on foot: the crowd, the guards and
// the mission-site people (Jade and Caleb at the reservoir, Derrick
// on the bridge) get a small box each in the player's collider list,
// so he cannot walk through a pedestrian, a guard or a friend. Only
// the people of the scene actually on screen are listed, so nobody
// leaves a phantom box in a shared arrival lot where their scene is
// hidden, and the list stays short (the hub crowd is about 40
// people, the trek crowd about 30). The boxes are rebuilt from the
// live positions each call, so they follow the walkers.
function crowdBoxes(list) {
  const out = [];
  for (const p of list) {
    if (!p || !p.group) continue;
    out.push({ x0: p.x - 0.3, z0: p.z - 0.3, x1: p.x + 0.3, z1: p.z + 0.3 });
  }
  return out;
}
function activePersonBoxes() {
  const out = [];
  for (const h of humans) {
    if (!h || !h.group || !h.group.parent || !h.group.parent.visible) continue;
    if (h.name === 'guard1' || h.name === 'guard2') continue; // patrol boxes below
    const hx = h.group.position.x, hz = h.group.position.z;
    out.push({ x0: hx - 0.3, z0: hz - 0.3, x1: hx + 0.3, z1: hz + 0.3 });
  }
  if (mission2.visible) {
    for (const b of crowdBoxes(cityPedestrians)) out.push(b);
    for (const gp of guardPatrol) {
      if (!gp.group) continue;
      const gx = gp.group.position.x, gz = gp.group.position.z;
      out.push({ x0: gx - 0.3, z0: gz - 0.3, x1: gx + 0.3, z1: gz + 0.3 });
    }
  }
  return out;
}
function act2Colliders() {
  // Real Astoria is its own scene: only its own building boxes apply
  // (astoriaColliders, built from the real OSM footprints). Without
  // this exception the mission yard boxes would block the streets.
  if (astoriaActive) return astoriaColliders;
  // The trek street is its own scene: only its own car boxes apply
  // (trekColliders, registered in buildTrekStreet). Without this
  // exception the substation yard fences (mission2Colliders, still
  // selected while state.mission is 2) block the street: the
  // full-width fence at z 12.35-12.7 stopped the trek 58 m short of
  // the bridge marker (round 17).
  if (trekActive) return trekColliders.concat(crowdBoxes(trekPedestrians));
  let list;
  if (inValveRoom) list = valveRoomColliders;
  else if (state.mission === 2) list = mission2Colliders;
  else if (state.mission === 1) list = mission1Colliders;
  else if (state.mission === 3) list = mission3Colliders;
  else list = mission1Colliders;
  // The shared arrival lot shows the car in its own bay, not the
  // mission lot bay: the mission lot car boxes would be phantom
  // walls here, so they are left out and the arrival car gets a box
  // at its real position and yaw. Without it the player walked
  // straight through his own car in the lot.
  if (arrivalGroup && arrivalGroup.visible && arrivalCar && !inValveRoom) {
    const parked = parkedLotBoxes[state.mission] || [];
    const base = list.filter(b => parked.indexOf(b) < 0);
    const boxes = base.concat([carBoxAt(arrivalCar.position.x, arrivalCar.position.z, arrivalCar.rotation.y)], activePersonBoxes());
    if (state.mission === 1 && !stationDoorOpen) boxes.push(STATION_DOOR_BOX);
    return boxes;
  }
  if (state.mission === 1 && !inValveRoom && !stationDoorOpen) return list.concat([STATION_DOOR_BOX], activePersonBoxes());
  const people = activePersonBoxes();
  return people.length ? list.concat(people) : list;
}
// Frame errors are logged once per distinct message so a live check
// can capture them from the console instead of the game freezing on
// the last good frame with no trace of why. They also go on the
// on-screen banner (core.js): the checker toolset has no console
// access, so a frozen canvas must carry its reason in the screenshot
// itself. The banner counts every error, not just distinct ones.
const _frameErrorsSeen = new Set();
function logFrameError(e) {
  try {
    const msg = (e && e.message) ? e.message : String(e);
    try { showFrameErrorBanner(msg); } catch (err) { /* banner is best effort */ }
    if (_frameErrorsSeen.has(msg)) return;
    _frameErrorsSeen.add(msg);
    console.error('[LastSignal frame error] ' + msg, e);
  } catch (err) { /* logging must never break the loop */ }
}
// The render loop must never die on a bad frame: if any per-frame
// update throws (a rigged model, a mixer, a sound call), the frame
// still renders with whatever state was reached, and the next frame
// tries again. Before this wrapper, one throw before the render
// call froze the canvas on the last good frame - which is exactly
// what the live check saw at every Act II travel arrival (the drive
// street stayed on screen, drags did not orbit, WASD moved nothing
// visibly, while the DOM and the game logic kept working).
let _renderFailStreak = 0;
let _skinnedFallbackDone = false;
function animate() {
  if (!actActive) return;
  actRaf = requestAnimationFrame(animate);
  // A morph push since the last frame (a cast arrival registering
  // lip-sync) can leave a sharer mesh in this scene without its
  // morphTargetInfluences, which throws inside renderer.render and
  // freezes the canvas. Heal once per push generation, before the
  // frame renders (see core.js). O(1) when nothing was pushed.
  try { healMorphsIfDirty(scene); } catch (e) { /* healing is best effort */ }
  try { animateFrame(); _renderFailStreak = 0; }
  catch (e) {
    logFrameError(e);
    // The frame (or its render) threw: heal any morph-poisoned mesh
    // in the scene and retry the render once, so a sharer the push
    // sweeps missed fixes itself instead of freezing the canvas.
    try { healMorphInfluences(scene); } catch (e0) { /* best effort */ }
    try { renderer.render(scene, camera); _renderFailStreak = 0; }
    catch (e2) {
      logFrameError(e2);
      // The render itself is throwing, so no frame can present and
      // the canvas stays frozen on the last good frame (the Mission
      // 2 arrival freeze: logic and DOM kept running over a frozen
      // street). As a last resort, after a streak of render
      // failures, hide every skinned mesh in the scene (the rigged
      // people are the only Mission 2 content class the other
      // arrivals never render) and let the rest of the world
      // present. The banner keeps the original error on screen, so
      // a live check can still read what broke; the game stays
      // playable instead of frozen.
      _renderFailStreak++;
      if (_renderFailStreak >= 10 && !_skinnedFallbackDone) {
        _skinnedFallbackDone = true;
        _renderFailStreak = 0;
        try {
          scene.traverse(o => { if (o.isSkinnedMesh) o.visible = false; });
          showFrameErrorBanner('render fallback: skinned meshes hidden after repeated render failures - see error above');
        } catch (e3) { /* fallback is best effort */ }
      }
    }
  }
}

// Every place sound stays at its place: the ambient follows the
// scene on screen, never the player around the map. The dam roar
// plays only at the reservoir and falls off with distance from the
// dam, silent once he has left; the substation hum only in the
// yard; the bridge wind only on the bridge; the road, the lots,
// Astoria and the trek street get city sound. Runs at the top of
// the frame, before the drive and seat branches return early.
function updatePlaceAmbient() {
  try {
    let placeAmbient = null;
    if (travelActive || lotEntryActive || lotExitActive || trekActive || astoriaActive) placeAmbient = 'city';
    else if (arrivalGroup && arrivalGroup.visible) placeAmbient = 'city';
    else if (mission1.visible) placeAmbient = 'dam';
    else if (mission2.visible) placeAmbient = 'substation';
    else if (mission3.visible) placeAmbient = 'bridge';
    if (placeAmbient) setAmbient(placeAmbient);
    if (placeAmbient === 'dam') {
      let lvl;
      if (inValveRoom) lvl = 0.2;
      else {
        const d = dist2D(camera.position.x, camera.position.z, DAM_X, DAM_Z);
        lvl = Math.max(0, Math.min(1.0, 1.15 - d * 0.04));
      }
      if (Math.abs(lvl - lastDamLevel) > 0.02) { lastDamLevel = lvl; setAmbientLevel(lvl); }
    }
  } catch (e) { /* sound is best effort, never break the frame */ }
}
function animateFrame() {
  const t = Date.now() / 1000;
  const dt = animateFrame.lastT === undefined ? 0.016 : Math.min(0.1, t - animateFrame.lastT);
  animateFrame.lastT = t;
  // Live New York clock: re-check the real New York time every 30 s
  // of wall time and re-apply the time of day if the band changed, so
  // the world follows the world clock while he plays. It runs before
  // the drive and seat branches below, so it ticks during drives too.
  if (t - lastNyClockCheck >= 30) {
    lastNyClockCheck = t;
    try { applyNewYorkClock(false); } catch (e) { /* clock is best effort */ }
  }
  // The real street light rides over the camera (the player on foot,
  // the car on a drive), so the ground and people around him are lit
  // at dusk and night wherever he is outdoors.
  if (nightLight.intensity > 0) nightLight.position.set(camera.position.x, 6.5, camera.position.z);
  updatePlaceAmbient();
  // During the drive between missions the travel sequence owns the
  // camera: the road and the city scroll past, WASD is ignored, and the
  // mission camera control below is skipped so it cannot fight the drive.
  if (travelActive) {
    updateTravelDrive(dt, t);
    renderer.render(scene, camera);
    return;
  }
  // Driving out of the lot: the exit phase owns the camera while he
  // drives the car out of the place he is in. It runs before the
  // parked-seat branch because he is seated in the car, and the seat
  // view would otherwise hold the camera still.
  if (lotExitActive) {
    updateLotExitDrive(dt, t);
    renderer.render(scene, camera);
    return;
  }
  // Driving into the lot: the entry phase owns the camera while he
  // drives the car in and parks it himself in front of the building.
  // Same place in the loop as the exit phase, for the same reason.
  if (lotEntryActive) {
    updateLotEntryDrive(dt, t);
    renderer.render(scene, camera);
    return;
  }
  // While the player is seated in a parked car, the seat owns the
  // camera: a chase view from behind the car so he sees himself in the
  // driver's seat and the door he can click. Movement and the normal
  // presence hook are skipped, so the avatar is not forced to stand and
  // the camera does not snap back to the pre-drive position.
  if (parkedSeatActive) {
    updateParkedSeatView();
    updateDoorSwing(dt);
    // The yard stays alive while he sits in the car: guards keep
    // walking their patrol (movement only - the walk-up bluff
    // trigger must never fire while he is still seated). The
    // guardsDown check lives inside updateGuardPatrol now, so the
    // integrity sweep and look heal run even after stand-down.
    if (mission2.visible) updateGuardPatrol(t, dt);
    renderer.render(scene, camera);
    return;
  }
  // A car door that was opened keeps swinging even after the player is
  // on foot, so it finishes opening, waits a beat, then swings shut.
  updateDoorSwing(dt);
  // The station door handle turn and swing runs on the same frame loop,
  // so the lever turns and the door opens while the player watches.
  updateStationDoorAnim(dt);
  // In third-person the camera was left behind the avatar last frame;
  // put it back on the player BEFORE the walk-up triggers below read
  // camera.position as the player position. The triggers used to run
  // first, so in third person they measured from the camera 4 m behind
  // him and the key pickup, the station door and the valve walk-ups
  // never fired in the default view (only clicks worked).
  beginPlayerFrame(camera, state.mission === 3 ? 1.9 : 1.7);
  // Valve room: walking up to a valve wheel opens the pressure controls,
  // so the puzzle opens when the player reaches the valves.
  if (state.mission === 1 && mission1.visible && inValveRoom && !valveOpen && !state.waterStable && Date.now() > valveReopenAt
    && document.getElementById('dialogue').classList.contains('hidden')
    && document.getElementById('valveModal').classList.contains('hidden')) {
    for (const vx of [-3, 0, 3]) {
      if (playerDist2D(vx, -5.7) < 1.8) { openValveModal(); break; }
    }
  }
  // Arrival: the player stepped off the train at Rondout station. The
  // mission only starts once he walks off the platform toward the
  // facility: crossing world z 307 (local z 7 + STATION_DZ) on the
  // dirt track, past the platform end at world z 311. He spawns at
  // world z 312.3, so this cannot fire at spawn, and the flag makes
  // it fire exactly once per Act II entry.
  if (state.mission === 1 && mission1.visible && !mission1Started && !arrivalDone
    && document.getElementById('dialogue').classList.contains('hidden')
    && document.getElementById('valveModal').classList.contains('hidden')) {
    if (camera.position.z < 307) {
      arrivalDone = true;
      // Walking off the platform leads to the rental car, not straight
      // into the mission: the briefing starts only after the rental drive.
      showTakeRentalButton();
      toast('Take the rental car to the water facility - 0.05 ZAMA. Click the car, or tap Take the rental car.');
    }
  }
  // The rental car by the platform: walking up to it offers the drive,
  // so a player who does not think to click still gets the button.
  if (state.mission === 1 && mission1.visible && !mission1Started && stationRental
    && document.getElementById('dialogue').classList.contains('hidden')
    && document.getElementById('valveModal').classList.contains('hidden')) {
    if (dist2D(camera.position.x, camera.position.z, 4.5, 309.0) < 4) {
      showTakeRentalButton();
      if (t - rentalToastAt > 6) {
        rentalToastAt = t;
        toast('Rental car - 0.05 ZAMA. Take it to the water facility.');
      }
    }
  }
  // Station key: walking right up to the hook picks it up, so a missed
  // click is not a dead end. The radius is 0.75 m, not the original
  // 1.2 m: at 1.2 m the walk to the door itself passed through it, so
  // the key was taken silently on the way in and the door read as
  // needing no key at all. At 0.75 m the straight walks from the
  // parked car and from Caleb to the door still pass clear (both over
  // 1.3 m from the hook), while a player who walks to the glowing key
  // and stops a step short of it still gets the pickup - the wall
  // stops him 0.4 m short of the hook, so the old 0.6 m left only
  // 0.45 m of sideways tolerance and a near miss got no feedback.
  if (state.mission === 1 && mission1.visible && !inValveRoom && !hasKey('station')
    && document.getElementById('dialogue').classList.contains('hidden')
    && document.getElementById('valveModal').classList.contains('hidden')) {
    if (playerDist2D(1.5, -0.6) < 0.75) {
      giveKey('station', 'station key');
      state.inventory.push('Station key'); updateHUD();
      toast('Picked up the station key. The station door is unlocked.');
      sfxRepair();
      try { if (window._stationKey) window._stationKey.visible = false; } catch (e) { /* ignore */ }
      try { if (window._stationKeyHit) window._stationKeyHit.visible = false; } catch (e) { /* ignore */ }
      try { if (window._stationKeyLabel) window._stationKeyLabel.visible = false; } catch (e) { /* ignore */ }
    try { if (window._stationKeyMarker) window._stationKeyMarker.visible = false; } catch (e) { /* ignore */ }
    }
  }
  // Station door: walking up to the entrance enters the valve room, so
  // the player can get in by walking through the door even if the click
  // misses. The door is also clickable (see the Mission 1 targets).
  // The player starts 8.7 m back, so this cannot fire at spawn. The
  // door is locked: it needs the station key, which is on a hook beside
  // the door (see buildMission1). Without the key the door shows it is
  // locked instead of opening, so the player is never stuck - the key
  // is right there before he needs the door.
  if (state.mission === 1 && mission1.visible && !inValveRoom
    && document.getElementById('dialogue').classList.contains('hidden')
    && document.getElementById('valveModal').classList.contains('hidden')) {
    if (playerDist2D(0, -0.68) < 1.8) {
      if (!mission1Started) {
        if (t - stationDoorLockedAt > 3) {
          stationDoorLockedAt = t;
          toast('Take the rental car to the water facility first - it costs 0.05 ZAMA and is waiting by the platform.');
        }
      } else if (hasKey('station')) tryStationDoor('outside');
      else if (t - stationDoorLockedAt > 3) {
        stationDoorLockedAt = t;
        toast('Locked - needs the station key. It is on the hook beside the door.');
        sfxThud();
      }
    }
  }
  // (beginPlayerFrame already ran above, before the walk-up triggers,
  // so the camera is on the player and movement starts from his feet.)
  // Frame-rate independent walking: 3 m/s at any frame rate. The
  // old fixed step per frame crawled or froze on a slow PC, which
  // read as not moving at all.
  const sp = 3 * dt;
  // Climb back down between steps: holding S, the down arrow, or the
  // CLIMB DOWN button starts the descent; the frame loop below moves
  // him plank by plank while held and rests him on release.
  try { updateCatwalkDownBtn(); } catch (e) { /* button is best effort */ }
  if (!catwalkClimb && (keys['s'] || keys['arrowdown'] || catwalkDownHeld)) {
    try { beginCatwalkDescend(); } catch (e) { /* descend is best effort */ }
  }
  if (catwalkClimb) {
    // The climb path owns the player while a hold runs: WASD cannot
    // pull him off the planks, and the camera follows the path, so
    // the climb is watched, not teleported. The auto fallback (no
    // hold prompt could run) advances on frame time instead. A
    // descent advances only while S, the down arrow, or CLIMB DOWN
    // is held; release rests him gripping the planks. Holding W or
    // the up arrow abandons a resting descent where he grips.
    if (catwalkClimb.dir < 0) {
      if (keys['w'] || keys['arrowup']) {
        catwalkClimb = null;
        try { endClimbCamera(); } catch (e) { /* ignore */ }
      } else {
        if (keys['s'] || keys['arrowdown'] || catwalkDownHeld) {
          catwalkClimb.progress = Math.min(1, catwalkClimb.progress + dt / 2.2);
        }
        const cpos = catwalkPathPos(catwalkClimb);
        camera.position.x = cpos.x; camera.position.z = cpos.z;
        catwalkGroundY = cpos.y;
        try { setPlayerPos(cpos.x, cpos.z); } catch (e) { /* ignore */ }
        if (catwalkClimb.progress >= 1) finishCatwalkDescend();
      }
    } else {
      if (catwalkClimb.auto) catwalkClimb.progress = Math.min(1, catwalkClimb.progress + dt / 2.2);
      const cpos = catwalkPathPos(catwalkClimb);
      camera.position.x = cpos.x; camera.position.z = cpos.z;
      catwalkGroundY = cpos.y;
      try { setPlayerPos(cpos.x, cpos.z); } catch (e) { /* ignore */ }
      if (catwalkClimb.auto && catwalkClimb.progress >= 1) { climbHolding = false; advanceClimb(); }
    }
  }
  if (!catwalkClimb) {
    const mv = moveDelta(keys, state.yaw, sp);
    const resolved = resolveMove(camera.position.x, camera.position.z, mv.dx, mv.dz, act2Colliders());
    camera.position.x = resolved.x; camera.position.z = resolved.z;
    camera.position.x = Math.max(camBounds.x[0], Math.min(camBounds.x[1], camera.position.x));
    camera.position.z = Math.max(camBounds.z[0], Math.min(camBounds.z[1], camera.position.z));
    // Stepping off the planks back to deck level eases down instead
    // of dropping in one frame.
    if (catwalkGroundY > 0 && (keys['w'] || keys['a'] || keys['s'] || keys['d'] || keys['arrowup'] || keys['arrowleft'] || keys['arrowdown'] || keys['arrowright'])) {
      catwalkGroundY = Math.max(0, catwalkGroundY - dt * 1.4);
    }
  }
  // Get in car: the button is a proximity offer, refreshed every
  // frame he is on foot, so it appears when he walks up to his car
  // and goes away when he walks off.
  try { updateGetInButton(); } catch (e) { /* button is best effort */ }
  const moving = (catwalkClimb && (catwalkClimb.dir > 0 || keys['s'] || keys['arrowdown'] || catwalkDownHeld)) || keys['w'] || keys['a'] || keys['s'] || keys['d'] || keys['arrowup'] || keys['arrowleft'] || keys['arrowdown'] || keys['arrowright'];
  const strafing = ((keys['a'] || keys['arrowleft']) ? -1 : 0) + ((keys['d'] || keys['arrowright']) ? 1 : 0);
  camera.rotation.order = 'YXZ';
  const sway = document.getElementById('dialogue').classList.contains('hidden') ? 1 : 0.4;
  const wind = state.mission === 3 ? 0.02 : 0.004; // the bridge sways in the wind
  camera.rotation.y = state.yaw + Math.sin(t * 0.7) * 0.004 * sway;
  camera.rotation.x = state.pitch + Math.sin(t * 0.9 + 1.3) * 0.003 * sway;
  // Lean into a strafe so sideways movement reads, and bob with the
  // player's steps (not a constant sway): the bob is strong and quick
  // while moving and settles to a faint idle sway when still, so WASD
  // visibly moves the world instead of gliding through it.
  camera.rotation.z = Math.sin(t * 0.5) * wind * sway - strafing * 0.02 * sway;
  const bobAmp = moving ? 0.035 : 0.008;
  const bobFreq = moving ? 5.2 : 0.8;
  camera.position.y = (state.mission === 3 ? 1.9 + catwalkGroundY : 1.7) + Math.sin(t * bobFreq) * bobAmp * sway;
  if (waterMesh) waterMesh.position.y = DAM_WATER_Y + Math.sin(t * 0.6) * 0.02;
  for (const ch of chargeMeshes) {
    if (!state.derrickDown && ch.material.emissive) ch.material.emissiveIntensity = 1.2 + Math.sin(t * 5) * 0.8;
  }
  for (const h of humans) {
    const bt = t * 1.1 + h.phase;
    // Breathe on Y only: X/Z keep the build scale (body width), so
    // a wide build stays wide and kit sized to the build-time
    // bounding box stays on the body's surface.
    h.group.scale.set(h.baseScaleX !== undefined ? h.baseScaleX : h.baseScale, h.baseScale * (1 + Math.sin(bt) * 0.012), h.baseScaleZ !== undefined ? h.baseScaleZ : h.baseScale);
  }
  // Guards patrol the gate line while the yard is shown and they have
  // not stood down, so the yard feels alive and the player can see the
  // guards are the way in. They walk back and forth in x around their
  // post and face the direction they walk (the Caleb scan faces +z, so
  // +x is rotation.y = PI/2 and -x is -PI/2; a rigged guard adds
  // its own faceYaw, PI for the -Z Atlas rigs). The key card rides on
  // guard1's belt, so it follows him; the "!" markers pulse above them.
  // The movement gate is the yard being shown, NOT the mission
  // number: the yard can be on screen without state.mission === 2
  // (a map drive to the substation during Mission 1 shows the yard
  // through restoreMissionScene), and gating the walk on the mission
  // number left both guards standing frozen at their posts on the
  // live check while the yard rendered around them. Only the
  // walk-up bluff trigger below stays mission-gated: the shared
  // arrival lot sits on the same origin coordinates as the yard, so
  // without that gate the trigger fired inside the lot (a Symposium
  // arrival put the player 1.7 m from a guard patrol point) while
  // the yard was hidden.
  if (mission2.visible) {
    updateGuardPatrol(t, dt);
    if (!guardsDown && state.mission === 2 && mission2BriefingDone
      && document.getElementById('dialogue').classList.contains('hidden')
      && document.getElementById('valveModal').classList.contains('hidden')
      && document.getElementById('scadaModal').classList.contains('hidden')) {
      for (const gp of guardPatrol) {
        if (dist2D(camera.position.x, camera.position.z, gp.group.position.x, gp.group.position.z) < 4) {
          guardDialogue();
          break;
        }
      }
    }
  }
  // Stood-down facing and idle now live inside updateGuardPatrol
  // (called above whenever the yard is shown), so the integrity
  // sweep and look heal keep running after stand-down instead of
  // stopping at the old !guardsDown gate. The final facing word
  // after the gesture pass below is unchanged.
  // The key card sits on guard1's front belt: while it is visible,
  // keep it on him so the player always finds it where he is. He
  // stands down facing the player (see guardDialogue), so the card
  // rides 0.24 m in front of his centre at belt height, offset to
  // his right hand side, clear of his torso and arm; the old fixed
  // z +0.24 spot only worked while he faced south. The marker above
  // it pulses so the player can tell WHICH guard has the card.
  if (state.mission === 2 && keycardMesh && keycardMesh.visible && guardPatrol.length) {
    const g1 = guardPatrol[0].group.position;
    let fdx = camera.position.x - g1.x, fdz = camera.position.z - g1.z;
    const fl = Math.hypot(fdx, fdz);
    if (fl > 0.01) { fdx /= fl; fdz /= fl; } else { fdx = 0; fdz = 1; }
    keycardMesh.position.set(g1.x + fdx * 0.24 + fdz * 0.12, 1.02, g1.z + fdz * 0.24 - fdx * 0.12);
    keycardMesh.rotation.y = Math.atan2(fdx, fdz); // card face toward the player
    if (window._keycardHit) window._keycardHit.position.set(g1.x + fdx * 0.15, 1.05, g1.z + fdz * 0.15);
    if (window._keycardMarker) {
      const ms = 0.55 + Math.sin(t * 4) * 0.08;
      window._keycardMarker.scale.set(ms, ms, 1);
      window._keycardMarker.material.opacity = 0.85 + Math.sin(t * 4) * 0.15;
    }
    if (window._keycardGlow) window._keycardGlow.material.opacity = 0.4 + Math.sin(t * 3) * 0.15;
  }
  // Living city traffic (Mission 2 only, not while trekking): cars drive
  // the road in both directions and the train runs the elevated track,
  // looping so the street never empties. This is the movement the player
  // sees even when standing still, and it makes WASD travel read against
  // it. Pedestrians walk the sidewalks, and the traffic jam honks.
  // The living city runs whenever the yard is shown, not only in
  // Mission 2: visiting the substation from the map during another
  // mission left every pedestrian frozen in the bind pose, arms
  // spread, in front of the control room (user 2026-12-13).
  if (mission2.visible && !trekActive) {
    for (const c of cityCars) {
      c.group.position.x += c.speed * dt;
      rollCarWheels(c.group, Math.abs(c.speed) * dt, 0);
      if (c.group.position.x > 46) c.group.position.x = -46;
      if (c.group.position.x < -46) c.group.position.x = 46;
    }
    if (cityTrain) {
      cityTrain.position.x += 9 * dt;
      if (cityTrain.position.x > 55) cityTrain.position.x = -55;
    }
    // Per-pedestrian isolation: one bad rigged upgrade or mixer must
    // not take the whole frame (and with it the render) down with
    // it. The error still lands on the banner via logFrameError.
    for (const p of cityPedestrians) { try { updatePedestrian(p, dt); } catch (e) { logFrameError(e); } }
    // The player is a fixed person to the crowd: walkers step around
    // him instead of brushing through him.
    try { separateCrowd(cityPedestrians, getPlayerPos(), dt); } catch (e) { logFrameError(e); }
    updateChatter(cityChatter, cityPedestrians, cityChatterBubbles, dt, camera.position.x, camera.position.z);
    // A city car honks when the player steps into the road ahead of
    // it: close ahead in its direction of travel and in its lane.
    // The player cannot walk into the road (the yard edge is z -6,
    // the near lane is z -10.5), so the honk fires when he stands at
    // the edge in the car's path, 4.5 m from the lane. The same horn
    // as the player's, quieter and more distant, one honk per car
    // per 8 s, so the street never honks constantly.
    for (const c of cityCars) {
      if (t < (c.honkAt || 0)) continue;
      // The player's ground position, not the camera: in third
      // person the camera trails 4 m behind him, so the camera
      // would put him behind the car he is standing in front of.
      const pp = getPlayerPos();
      if (!pp) continue;
      const dir = c.speed >= 0 ? 1 : -1;
      const ahead = (pp.x - c.group.position.x) * dir;
      const lateral = Math.abs(pp.z - c.group.position.z);
      if (ahead > 0 && ahead < 8 && lateral < 5) {
        try { sfxHorn(0.3); } catch (e) { /* horn is decoration */ }
        c.honkAt = t + 8;
      }
    }
    hornTimer += dt;
    if (hornTimer > 9) { hornTimer = 0; honkHorn(); }
  }
  updateTrek(dt, t); // on-foot trek, no-op when inactive
  // The station key bobs gently on its hook, so it catches the eye.
  if (window._stationKey && window._stationKey.visible) {
    window._stationKey.position.y = 1.5 + Math.sin(t * 2) * 0.06;
    window._stationKey.rotation.y = Math.sin(t * 1.2) * 0.4;
    if (window._stationKeyMarker) {
      const ks = 0.8 + Math.sin(t * 4) * 0.12;
      window._stationKeyMarker.scale.set(ks, ks, 1);
      window._stationKeyMarker.material.opacity = 0.85 + Math.sin(t * 4) * 0.15;
    }
  }
  updateSpeakingGestures(t); // speaking bob, nod, lean and turn (no-op with no speaker)
  // Stood-down guards face the player LAST: gestures write every
  // registered human's rotation each frame (a listener turn toward
  // whoever spoke last would swing the guards away from the player
  // after any later line), so re-apply the guard facing after the
  // gesture pass. The patrol block above already ran before
  // gestures and its facing is adopted as the rest pose, so only
  // the stood-down facing needs this final word.
  if (mission2.visible && guardsDown) faceGuardsAtPlayer();
  // Sound: footsteps while moving, heartbeat and score tension. The bomb
  // countdown and the bridge gap are the tense moments here.
  // (`moving` is computed above, with the camera bob.)
  let tension = state.mission === 3 ? 0.55 : (state.mission === 2 ? 0.4 : 0.15);
  let hb = 0;
  if (state.mission === 2 && bombInterval) { tension = 0.7 + (1 - bombTime / 90) * 0.2; hb = bombTime <= 30 ? 100 : 70; }
  if (state.mission === 3 && gapActive) { tension = 0.85; hb = 110; }
  if (chaseActive) { tension = 0.8; hb = 105; }
  setTension(tension);
  soundTick(dt, { moving, heartbeatBpm: hb });
  updateDeckChase(dt); // Verrazzano deck chase, no-op when inactive
  // Third-person: show the player avatar and put the camera behind it.
  {
    const mv2 = moveDelta(keys, state.yaw, 1);
    applyPlayerPresence({
      scene, camera, x: camera.position.x, z: camera.position.z,
      yaw: state.yaw, pitch: state.pitch, moving,
      moveDx: catwalkClimb ? catwalkClimb.dirX : mv2.dx,
      moveDz: catwalkClimb ? catwalkClimb.dirZ : mv2.dz,
      dt, t, eyeY: state.mission === 3 ? 1.9 + catwalkGroundY : 1.7,
      groundY: state.mission === 3 ? catwalkGroundY : 0, camBounds
    });
    if (catwalkClimb) {
      // Face along the climb and pose hand over hand on the planks,
      // after the presence pass has placed the avatar and run the
      // mixer, so the pose deltas land on this frame's bones.
      try {
        const rig = getAvatar();
        if (rig) { rig.rotation.y = Math.atan2(catwalkClimb.dirX, catwalkClimb.dirZ); catwalkPose(catwalkClimb.rung); }
      } catch (e) { /* pose is best effort */ }
      // Frame the climb side-on so his body, hands and feet on the
      // planks are clearly visible through the whole climb, up or
      // down, with no manual camera change. Dragging orbits around
      // him (state.yaw is the orbit offset).
      try {
        const pp = getPlayerPos() || { x: camera.position.x, z: camera.position.z };
        frameClimbCamera(camera, pp.x, catwalkGroundY, pp.z, state.yaw, 1);
      } catch (e) { /* climb camera is best effort */ }
    }
  }
  updatePressureGauges(dt, t); // valve-room gauges: needles ease to the live pressure, sight-glass water flows
  renderer.render(scene, camera);
}
animate();
// ---------- Boot ----------
buildMission1();
buildMission2();
buildMission3();
setObjectives(OBJ1, 0); updateHUD(); initVoiceUI();
initSoundUI(); // procedural sound: ambient, effects, score, sound toggle
setAmbient('dam'); // the dam: the roar of water flowing, loud near the dam
setTension(0.15);
// Wire the wallet Connect button. Act I and Act III call initZamaUI on
// their own boot, but Act II boots standalone when the player resumes
// here (or loads ?act=2) and game.js is never imported, so without this
// the Connect button has no handler and clicking it does nothing.
initZamaUI();
loadHumans();
