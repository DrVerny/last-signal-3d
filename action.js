// THE LAST SIGNAL - small shared helpers for the action sequences.
// The action banner (a persistent goal line during a run or chase) and
// the hit flash (a full-screen colour pulse) are created lazily in code,
// so no HTML edits are needed for them. Everything here is guarded:
// if the DOM is unavailable, the helpers are silent no-ops.

import * as THREE from 'three';
import { makeRiggedPerson, updateRiggedPerson, queueUpgrade, processUpgradeQueue, pickLook, pickBodyType, pickAge, ageTraits } from './crowd.js';

let bannerEl = null, flashEl = null;

function ensureBanner() {
  if (bannerEl) return bannerEl;
  try {
    bannerEl = document.createElement('div');
    bannerEl.id = 'actionBanner';
    bannerEl.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);' +
      'background:rgba(8,14,20,.92);border:1px solid #ffd166;border-radius:10px;' +
      'padding:10px 18px;z-index:18;color:#ffd166;font-size:15px;letter-spacing:1px;' +
      'text-align:center;max-width:92vw;display:none;pointer-events:none;';
    document.body.appendChild(bannerEl);
  } catch (e) { bannerEl = null; }
  return bannerEl;
}

export function showActionBanner(html) {
  const el = ensureBanner();
  if (!el) return;
  try { el.innerHTML = html; el.style.display = 'block'; } catch (e) { /* ignore */ }
}

export function hideActionBanner() {
  try { if (bannerEl) bannerEl.style.display = 'none'; } catch (e) { /* ignore */ }
}

// ---------- Trek direction guide ----------
// On the on-foot trek the gold BRIDGE marker sits 75 m from the spawn
// at night, too far to see. This small HUD pill sits just below the
// action banner and shows an arrow plus the metres left, so the player
// always knows which way to walk. Created lazily like the banner.
let trekGuideEl = null, trekGuideArrowEl = null, trekGuideDistEl = null, trekGuideLastM = -1;

function ensureTrekGuide() {
  if (trekGuideEl) return trekGuideEl;
  try {
    trekGuideEl = document.createElement('div');
    trekGuideEl.id = 'trekGuide';
    trekGuideEl.style.cssText = 'position:fixed;top:96px;left:50%;transform:translateX(-50%);' +
      'background:rgba(8,14,20,.92);border:1px solid #ffd166;border-radius:10px;' +
      'padding:6px 14px;z-index:18;color:#ffd166;font-size:15px;letter-spacing:1px;' +
      'text-align:center;display:none;pointer-events:none;';
    trekGuideEl.innerHTML = '<span id="trekGuideArrow" style="display:inline-block;">&#9650;</span> <span id="trekGuideDist">BRIDGE 75 m</span>';
    document.body.appendChild(trekGuideEl);
    trekGuideArrowEl = document.getElementById('trekGuideArrow');
    trekGuideDistEl = document.getElementById('trekGuideDist');
  } catch (e) { trekGuideEl = null; trekGuideArrowEl = null; trekGuideDistEl = null; }
  return trekGuideEl;
}

export function showTrekGuide() {
  const el = ensureTrekGuide();
  if (!el) return;
  trekGuideLastM = -1; // force the distance text to refresh on the next update
  try { el.style.display = 'block'; } catch (e) { /* ignore */ }
}

export function hideTrekGuide() {
  try { if (trekGuideEl) trekGuideEl.style.display = 'none'; } catch (e) { /* ignore */ }
}

// relRad is the bearing of the target relative to the player's facing
// (0 = dead ahead; positive when the target yaw is greater than the
// facing yaw). CSS rotate() is clockwise-positive while world yaw is
// counter-clockwise-positive viewed from above, so the arrow turns by
// -relRad: a target to the east while facing north (rel = -PI/2)
// rotates +PI/2 and the up arrow points right, at the target. The
// distance text only rewrites when the whole metre changes, so the
// per-frame call does not thrash the DOM.
export function updateTrekGuide(relRad, distM) {
  const el = ensureTrekGuide();
  if (!el) return;
  try {
    if (trekGuideArrowEl) trekGuideArrowEl.style.transform = 'rotate(' + (-relRad) + 'rad)';
    const m = Math.round(distM);
    if (m !== trekGuideLastM) {
      trekGuideLastM = m;
      if (trekGuideDistEl) trekGuideDistEl.textContent = 'BRIDGE ' + m + ' m';
    }
  } catch (e) { /* ignore */ }
}

function ensureFlash() {
  if (flashEl) return flashEl;
  try {
    flashEl = document.createElement('div');
    flashEl.id = 'actionFlash';
    flashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:19;' +
      'opacity:0;background:rgba(255,40,30,0.35);';
    document.body.appendChild(flashEl);
  } catch (e) { flashEl = null; }
  return flashEl;
}

// A quick full-screen colour pulse (a hit, a near miss). Fades out on its own.
export function flashScreen(color) {
  const el = ensureFlash();
  if (!el) return;
  try {
    el.style.background = color || 'rgba(255,40,30,0.35)';
    el.style.transition = 'none';
    el.style.opacity = '1';
    requestAnimationFrame(() => {
      el.style.transition = 'opacity .5s';
      el.style.opacity = '0';
    });
  } catch (e) { /* ignore */ }
}

// Flat distance on the ground plane, for dodge and goal checks.
export function dist2D(ax, az, bx, bz) {
  const dx = ax - bx, dz = az - bz;
  return Math.sqrt(dx * dx + dz * dz);
}

// A pulsing floating marker (a canvas-texture sprite), for run goals and
// climb points. Returns the sprite; the caller adds it to the scene and
// hides or removes it when the beat ends.
export function makeActionMarker(text, color) {
  try {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = color || '#ffd166';
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 52px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(text, 256, 82);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false }));
    s.scale.set(1.6, 0.4, 1);
    return s;
  } catch (e) { return null; }
}

// ---------------------------------------------------------------------------
// Mission briefing card. Every mission starts with a short card that says
// WHY: who asked, what is wrong, and what is at stake. Shown before the
// intro dialogue. opts: { title, calledBy, problem, stakes }.
// onStart runs when the player clicks "Start mission".
// The card is dismissible without starting: the X button, Escape, and a
// click on the backdrop all close it, and the mission stays startable
// afterwards - the start stays pending and tapping the Objectives panel
// (the mission board) opens the card again. Dismissing never runs
// onStart, so a dismissed briefing can never strand a mission whose
// next step is gated on the briefing (Mission 2's guard talk).
// ---------------------------------------------------------------------------
let briefingEl = null, briefingStart = null, briefingOpts = null;
let briefingKeysWired = false, briefingBoardWired = false;

function ensureBriefing() {
  if (briefingEl) return briefingEl;
  try {
    briefingEl = document.createElement('div');
    briefingEl.id = 'missionBriefing';
    briefingEl.style.cssText = 'position:fixed;inset:0;display:none;align-items:center;' +
      'justify-content:center;z-index:30;background:rgba(4,8,12,0.72);padding:14px;';
    briefingEl.innerHTML =
      '<div style="position:relative;max-width:560px;width:100%;background:#0b1118;border:1px solid #ffd166;' +
      'border-radius:14px;padding:20px 22px;color:#f2e9d8;box-shadow:0 10px 40px rgba(0,0,0,0.6);">' +
      '<div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:12px;">' +
      '<div id="briefTitle" style="color:#ffd166;font-size:20px;letter-spacing:2px;' +
      'text-transform:uppercase;"></div>' +
      '<button id="briefClose" type="button" aria-label="Close briefing" title="Close" style="flex:0 0 auto;width:44px;height:44px;' +
      'margin:-6px -6px 0 0;background:transparent;color:#ffd166;border:1px solid #ffd166;border-radius:8px;' +
      'font-size:26px;line-height:1;cursor:pointer;">\u00d7</button></div>' +
      '<div style="font-size:15px;line-height:1.55;">' +
      '<p style="margin:0 0 10px;"><span style="color:#ffd166;">Called in by:</span> ' +
      '<span id="briefBy"></span></p>' +
      '<p style="margin:0 0 10px;"><span style="color:#ffd166;">The problem:</span> ' +
      '<span id="briefProblem"></span></p>' +
      '<p style="margin:0 0 16px;"><span style="color:#ffd166;">What is at stake:</span> ' +
      '<span id="briefStakes"></span></p></div>' +
      '<button id="briefStart" style="background:#ffd166;color:#111;border:0;border-radius:8px;' +
      'padding:11px 22px;font-size:16px;cursor:pointer;width:100%;">Start mission</button>' +
      '<div id="briefHint" style="margin-top:10px;font-size:13px;line-height:1.4;color:#9fb0a8;"></div>' +
      '</div>';
    document.body.appendChild(briefingEl);
    const btn = briefingEl.querySelector('#briefStart');
    if (btn) btn.addEventListener('click', () => {
      hideBriefing();
      if (briefingStart) { const fn = briefingStart; briefingStart = null; briefingOpts = null; fn(); }
    });
    const closeBtn = briefingEl.querySelector('#briefClose');
    if (closeBtn) closeBtn.addEventListener('click', () => dismissBriefing());
    // Clicking the backdrop (the dimmed area around the card) closes
    // it; clicks inside the card do not.
    briefingEl.addEventListener('click', (e) => {
      if (e && e.target === briefingEl) dismissBriefing();
    });
    // Escape closes it, in the capture phase so a drive-skip handler
    // cannot also fire, and only while the card is actually up.
    if (!briefingKeysWired) {
      briefingKeysWired = true;
      try {
        window.addEventListener('keydown', (e) => {
          if (!briefingEl || briefingEl.style.display !== 'flex') return;
          const k = (e.key || '').toLowerCase();
          if (k === 'escape' || k === 'esc') {
            try { e.preventDefault(); } catch (err) { /* ignore */ }
            try { if (e.stopPropagation) e.stopPropagation(); } catch (err) { /* ignore */ }
            dismissBriefing();
          }
        }, true);
      } catch (err) { /* Escape is best effort */ }
    }
    // The mission board re-opens a dismissed briefing: tapping the
    // Objectives panel brings the card back so the mission can still
    // be started afterwards.
    if (!briefingBoardWired) {
      briefingBoardWired = true;
      try {
        const board = document.getElementById('objectives');
        if (board) board.addEventListener('click', () => { reopenBriefing(); });
      } catch (err) { /* board re-open is best effort */ }
    }
  } catch (e) { briefingEl = null; }
  return briefingEl;
}

export function showBriefing(opts, onStart) {
  const el = ensureBriefing();
  if (!el) { if (onStart) onStart(); return; }
  try {
    el.querySelector('#briefTitle').textContent = opts.title || 'Mission briefing';
    el.querySelector('#briefBy').textContent = opts.calledBy || '';
    el.querySelector('#briefProblem').textContent = opts.problem || '';
    el.querySelector('#briefStakes').textContent = opts.stakes || '';
    const hint = el.querySelector('#briefHint');
    if (hint) hint.textContent = onStart
      ? 'You can close this card and start the mission later - tap Objectives to open it again.'
      : 'Close this card any time - tap the X, press Escape, or tap outside it.';
    // A real mission start is stored so a dismissed card can be
    // re-opened from the Objectives panel. An info-only card (no
    // onStart) must not wipe a pending start.
    if (onStart) { briefingStart = onStart; briefingOpts = opts || null; }
    el.style.display = 'flex';
    // The briefing overlay sits at z-index 30 over the HUD at z-index 5,
    // so Connect wallet was visible but unclickable until Start mission.
    // Raise the HUD above the overlay while a briefing is up, so the
    // wallet can be connected first; hideBriefing restores it.
    try { const hud = document.getElementById('hud'); if (hud) hud.style.zIndex = '31'; } catch (e) { /* HUD raise is best effort */ }
  } catch (e) { if (onStart) onStart(); }
}

export function hideBriefing() {
  try {
    if (briefingEl) briefingEl.style.display = 'none';
    const hud = document.getElementById('hud'); if (hud) hud.style.zIndex = '';
  } catch (e) { /* ignore */ }
}

// Close the briefing WITHOUT starting the mission. The start stays
// pending on purpose, so the mission can still be started afterwards
// from the Objectives panel (the mission board).
export function dismissBriefing() {
  try { hideBriefing(); } catch (e) { /* ignore */ }
}

export function hasPendingBriefing() {
  return !!briefingStart;
}

// Re-open a briefing that was dismissed without starting. Returns
// true when the card was re-opened. Refuses while the card is already
// up or a dialogue is open, so it can never stack over either.
export function reopenBriefing() {
  try {
    if (!briefingStart || !briefingOpts) return false;
    if (briefingEl && briefingEl.style.display === 'flex') return false;
    const dlg = document.getElementById('dialogue');
    if (dlg && !dlg.classList.contains('hidden')) return false;
    showBriefing(briefingOpts, briefingStart);
    return true;
  } catch (e) { return false; }
}

// ---------------------------------------------------------------------------
// Pedestrians. A busy crowd like the reference video (a top-down plaza):
// everyone walks at a DIFFERENT pace (older people stroll, younger people
// walk briskly), in different directions, crossing each other's paths and
// flowing around each other, some alone and some in pairs or small groups
// side by side at the same pace, with natural arm swing, some looking
// down at a phone, some carrying shopping bags, some with hands in
// pockets, some with a bag over the shoulder, in varied coats and
// colours (black coats, brown jackets, a red coat, blue jeans, beige).
// They walk continuously across the space, entering and leaving, never
// standing still. No two walk at the same speed and nobody marches in
// lockstep: each pedestrian has its own pace and its own limb phase.
// The walk is procedural (legs, arms, bob, sway) so the crowd can have
// that variety; the rigged Walk clips only exist for the three main
// characters (Jade, Caleb, Nurse), and using them for pedestrians would
// turn the crowd into clones of the player characters.
// ---------------------------------------------------------------------------
// Coat colours from the video: black coats, dark navy, brown jackets,
// red coat, beige puffer, green jacket, grey, dark purple. These now live
// in crowd.js (SHIRT_COLOURS / PANTS_COLOURS) so the primitive and the
// rigged crowd share one clothing palette.
const PED_HAIR = [0x1a1a1a, 0x3a2a1a, 0x5a5a5a, 0x8a8a8a, 0xc8a848, 0x6a2a1a];
const PED_BAGS = [0xf2f2f2, 0x2a6ab0, 0xc02a2a, 0x2a8a7a, 0xd8b13a];
// Skin tones match the rigged crowd: Black, medium brown, fair White /
// Saxon, in roughly equal measure, so a primitive person who has not
// been upgraded yet already reads as the same mixed crowd. The fair
// tone is a warm beige, never pure white: a fair-skinned person is a
// real person, not a white statue.
const PED_SKINS = [0x2e1a0e, 0x5a3a22, 0x8a5a3a, 0xa06a42, 0xe8c8a8];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// Furniture a crowd walker must never pass through: flat boxes on the
// floor plan, { minX, maxX, minZ, maxZ }. A walker whose next step
// would land inside one stays put and turns away instead, so people
// walk around desks, benches and pillars instead of through them. The
// boxes already include a person-width margin, so the check is a plain
// point-in-box test.
export function pointInObstacles(x, z, obstacles) {
  if (!obstacles) return false;
  for (const b of obstacles) {
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return true;
  }
  return false;
}
// The first obstacle box containing a point, or null. The sidestep
// needs the box itself (which edge to clear), not just a yes/no.
export function obstacleAt(x, z, obstacles) {
  if (!obstacles) return null;
  for (const b of obstacles) {
    if (x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) return b;
  }
  return null;
}
// Give a built crowd its obstacle list after the fact (street scenes
// build the dressing before the list is complete), and move anyone who
// spawned inside a box to a clear spot on their lane, so nobody starts
// stuck inside a parked car or a tree.
export function attachObstacles(list, obstacles) {
  if (!list || !obstacles) return;
  for (const p of list) {
    if (!p) continue;
    p.obstacles = obstacles;
    if (pointInObstacles(p.x, p.z, obstacles)) {
      // A follower is not re-spawned: its side spot is recomputed from
      // its leader every frame, and updatePedestrian already falls
      // behind the leader or to the other side when that spot is
      // blocked. Re-spawning it would teleport it away from its group.
      if (p.leader) continue;
      const spot = clearSpawn(p.bounds, p.lane, obstacles);
      p.x = spot.x; p.z = spot.z;
      if (p.group) p.group.position.set(p.x, p.baseY || 0, p.z);
    }
  }
}
// Person-vs-person separation: nobody walks through anybody else. A
// uniform 1 m grid, rebuilt each call, so each person only tests the
// neighbours in its own and adjacent cells instead of the whole crowd:
// O(n) with a tiny constant, no all-pairs scan, no physics engine.
// Two people closer than 0.5 m (shoulder to shoulder) are pushed apart
// along the line between them. A standing person (speed 0: a chatter,
// a sitter, a member of staff) does not move; the walker gives way the
// whole overlap. A follower does not move either: its place is its
// leader's side, recomputed every frame. Two followers of different
// groups part their leaders instead. A follower brushing a standing
// stranger parts the follower's leader from the stranger, so the group
// steps around instead of the follower passing through them. Both
// standing means a chat group standing close on purpose, so they are
// left alone. A lane walker takes the across-lane part of the push as
// a sidestep (latOff, the same offset the obstacle dodge uses), so the
// lane clamp does not undo it, and the along-lane part moves them
// along the lane. A push that would land inside an obstacle is
// dropped, so separation never shoves anyone into a parked car or a
// tree.
//
// The optional player argument ({x, z}, the player's feet) makes the
// player a fixed person the crowd must go around, never through: a
// walker closer than 0.6 m (arm's length, a little wider than the
// person-to-person 0.5 because the player's own body is solid) is
// pushed out the whole overlap, with a sideways bias so a walker
// coming head-on slides around the player's side instead of hovering
// in front of him. A walker still 1.4 m out and heading at the player
// gets a gentle sideways nudge (scaled by dt) so the veer starts
// early and reads as a person stepping around, not a last-frame
// shove. Standing people are never pushed by the player's presence:
// he walked up to them, and his own person boxes keep him out of
// them. Callers where the player is in a car pass no player at all.
const SEP_DIST = 0.5;
const PLAYER_SEP = 0.6;
const PLAYER_VEER_DIST = 1.4;
const SEP_LATOFF_MAX = 2.4;
function clampLatOff(v) { return Math.max(-SEP_LATOFF_MAX, Math.min(SEP_LATOFF_MAX, v)); }
function applyPush(p, mx, mz) {
  // The whole step must land clear of every obstacle: the along-lane
  // part alone can shove a walker into a tree or a parked car if it is
  // not checked (a walker offset east of its lane, pushed south into a
  // tree trunk). If the full step lands inside a box, the along-lane
  // part is kept when it is clear on its own, so the walker still gives
  // way along the lane instead of freezing.
  if (!p.lane) {
    if (!p.obstacles || !pointInObstacles(p.x + mx, p.z + mz, p.obstacles)) { p.x += mx; p.z += mz; return; }
    // Blocked diagonally: keep whichever axis step is clear, and as
    // a last resort step back the way the push came from, so the
    // person still ends up out of the other person's spot instead
    // of staying overlapped because furniture boxed them in.
    if (!pointInObstacles(p.x + mx, p.z, p.obstacles)) { p.x += mx; return; }
    if (!pointInObstacles(p.x, p.z + mz, p.obstacles)) { p.z += mz; return; }
    if (!pointInObstacles(p.x - mx, p.z - mz, p.obstacles)) { p.x -= mx; p.z -= mz; }
    return;
  }
  if (p.lane.axis === 'x') {
    const nextLat = clampLatOff((p.latOff || 0) + mz);
    const testZ = p.lane.fixed + nextLat;
    const newX = p.x + mx;
    // The lateral coordinate follows latOff at once, not on the next
    // frame's lane clamp: a stale z with a new x reads as inside a
    // tree or on top of the other person for a whole frame.
    if (!p.obstacles || !pointInObstacles(newX, testZ, p.obstacles)) { p.x = newX; p.latOff = nextLat; p.z = testZ; return; }
    const oldZ = p.lane.fixed + (p.latOff || 0);
    if (!pointInObstacles(newX, oldZ, p.obstacles)) { p.x = newX; return; }
    // Both the full step and the along-lane step run into an obstacle
    // (a tree behind the person being avoided): sidestep sideways
    // around it instead of staying on top of the other person.
    for (const s of [1, -1]) {
      const sideLat = clampLatOff((p.latOff || 0) + s * 0.6);
      if (sideLat === (p.latOff || 0)) continue;
      if (!pointInObstacles(p.x, p.lane.fixed + sideLat, p.obstacles)) { p.latOff = sideLat; p.z = p.lane.fixed + sideLat; return; }
    }
    // Boxed in by furniture on every side (a walker who reached a
    // standing chat group beside a newsstand): step back along the
    // lane the way the push came from, so he still ends up out of
    // the standing person's spot instead of inside them.
    if (mx && !pointInObstacles(p.x - mx, oldZ, p.obstacles)) { p.x -= mx; }
  } else {
    const nextLat = clampLatOff((p.latOff || 0) + mx);
    const testX = p.lane.fixed + nextLat;
    const newZ = p.z + mz;
    if (!p.obstacles || !pointInObstacles(testX, newZ, p.obstacles)) { p.z = newZ; p.latOff = nextLat; p.x = testX; return; }
    const oldX = p.lane.fixed + (p.latOff || 0);
    if (!pointInObstacles(oldX, newZ, p.obstacles)) { p.z = newZ; return; }
    for (const s of [1, -1]) {
      const sideLat = clampLatOff((p.latOff || 0) + s * 0.6);
      if (sideLat === (p.latOff || 0)) continue;
      if (!pointInObstacles(p.lane.fixed + sideLat, p.z, p.obstacles)) { p.latOff = sideLat; p.x = p.lane.fixed + sideLat; return; }
    }
    if (mz && !pointInObstacles(oldX, p.z - mz, p.obstacles)) { p.z -= mz; }
  }
}
function headingOf(p) {
  // Unit heading for the veer test: lane walkers travel along their
  // lane axis, free walkers along their heading, followers with their
  // leader. (This used to read p.dir / p.yaw, which no pedestrian
  // carries, so every veer test saw a walker heading south.)
  const src = p.leader || p;
  const hd = src.heading || 0;
  if (src.lane) {
    if (src.lane.axis === 'x') return { x: Math.sin(hd) >= 0 ? 1 : -1, z: 0 };
    return { x: 0, z: Math.cos(hd) >= 0 ? 1 : -1 };
  }
  return { x: Math.sin(hd), z: Math.cos(hd) };
}
// A lane walker walks along the lane, never across it. Headings used
// to be random for lane walkers too, so the lane clamp ate the
// sideways part of every step and a walker whose heading sat near
// across the lane barely moved along it: two or three of them in one
// place, standing still in a clump. Snap a moving lane walker's
// heading to the lane axis, keeping the direction it chose. Standing
// groups (speed 0) keep their facing.
export function snapLaneHeading(p) {
  if (!p || !p.lane || !p.speed || p.leader) return;
  if (p.lane.axis === 'x') p.heading = Math.sin(p.heading) >= 0 ? Math.PI / 2 : -Math.PI / 2;
  else p.heading = Math.cos(p.heading) >= 0 ? 0 : Math.PI;
}
function pushAroundFixed(person, nx, nz, overlap) {
  // A walker meeting a standing person steps sideways as well as
  // back, the same pass the player gets below. A purely radial push
  // left lane walkers queued into a standing chat group, advancing
  // and being shoved back on the same line until a third walker
  // pushed them into the group for a frame.
  const h = headingOf(person);
  const cross = h.x * nz - h.z * nx;
  const side = cross > 0.05 ? -1 : (cross < -0.05 ? 1 : -1);
  const tx = -nz * side, tz = nx * side;
  applyPush(person, nx * overlap + tx * overlap * 0.9, nz * overlap + tz * overlap * 0.9);
}
export function separateCrowd(list, player, dt) {
  if (!list || !list.length) return;
  if (list.length < 2 && !player) return;
  // Three passes, the grid rebuilt each time: one pass leaves pairs
  // closer than 0.5 m in a dense cluster (a push from a third walker
  // can move someone back toward a pair already resolved), and the
  // later passes settle them. Still O(n) with a tiny constant.
  for (let pass = 0; pass < 3; pass++) {
  const grid = new Map();
  const n = list.length;
  for (let i = 0; i < n; i++) {
    const p = list[i];
    if (!p || !p.group) continue;
    const k = Math.floor(p.x) + ',' + Math.floor(p.z);
    let arr = grid.get(k);
    if (!arr) { arr = []; grid.set(k, arr); }
    arr.push(i);
  }
  for (let i = 0; i < n; i++) {
    const p = list[i];
    if (!p || !p.group) continue;
    const cx = Math.floor(p.x), cz = Math.floor(p.z);
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      for (let gz = cz - 1; gz <= cz + 1; gz++) {
        const arr = grid.get(gx + ',' + gz);
        if (!arr) continue;
        for (const j of arr) {
          if (j <= i) continue;
          const q = list[j];
          if (!q || !q.group) continue;
          const dx = p.x - q.x, dz = p.z - q.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= SEP_DIST * SEP_DIST) continue;
          let nx, nz, d;
          if (d2 < 1e-6) {
            // Exactly on top of each other: there is no line between
            // them to push along, so split them on the x axis instead
            // of leaving them coincident forever (the old code skipped
            // this case entirely).
            nx = 1; nz = 0; d = 0;
          } else {
            d = Math.sqrt(d2);
            nx = dx / d; nz = dz / d;
          }
          const overlap = SEP_DIST - d;
          // A standing person (speed 0: a chatter, a sitter, a member
          // of staff) does not move; the walker gives way the whole
          // overlap. A follower does not move either: its position is
          // recomputed from its leader every frame, so a push on it is
          // undone at once, and worse, the push is validated against
          // the lane position while the follower really stands at its
          // leader's side, so it can land inside a tree or a parked
          // car, or on top of its leader. Push the leader (the whole
          // group follows) or the stranger instead. Two followers of
          // different groups are both pinned, so part their leaders.
          // Both standing means a chat group standing close on purpose,
          // so they are left alone.
          const pFixed = !p.speed || p.leader;
          const qFixed = !q.speed || q.leader;
          if (pFixed && qFixed) {
            if (p.leader && q.leader && p.leader !== q.leader) {
              applyPush(p.leader, nx * overlap / 2, nz * overlap / 2);
              applyPush(q.leader, -nx * overlap / 2, -nz * overlap / 2);
            } else if (p.leader && !q.leader && !q.speed) {
              // A follower brushing a standing stranger: the follower
              // is pinned to its leader's side and the stranger will
              // not move, so the whole group steps away instead of
              // the follower passing through the stranger (this dip
              // reached 0.04 m before the fix).
              pushAroundFixed(p.leader, nx, nz, overlap);
            } else if (q.leader && !p.leader && !p.speed) {
              pushAroundFixed(q.leader, -nx, -nz, overlap);
            }
            continue;
          }
          if (pFixed) pushAroundFixed(q, -nx, -nz, overlap);
          else if (qFixed) pushAroundFixed(p, nx, nz, overlap);
          else {
            // Both walking: part them and step each to their own
            // right, so a head-on pair passes instead of advancing
            // and being pushed back on the same line forever, with
            // the next walkers queueing into a standing clump.
            const hp = headingOf(p), hq = headingOf(q);
            const side = overlap * 0.8;
            applyPush(p, nx * overlap / 2 - hp.z * side, nz * overlap / 2 + hp.x * side);
            applyPush(q, -nx * overlap / 2 - hq.z * side, -nz * overlap / 2 + hq.x * side);
          }
        }
      }
    }
  }
  if (player) {
    // The player is a fixed person: walkers go around him, never
    // through him. Standing people (speed 0) and standing groups are
    // left where they are; the player's own person boxes keep him
    // out of them. A follower's share of the push moves its leader.
    const pcx = Math.floor(player.x), pcz = Math.floor(player.z);
    for (let gx = pcx - 2; gx <= pcx + 2; gx++) {
      for (let gz = pcz - 2; gz <= pcz + 2; gz++) {
        const arr = grid.get(gx + ',' + gz);
        if (!arr) continue;
        for (const i of arr) {
          const p = list[i];
          if (!p || !p.group || !p.speed) continue;
          const target = p.leader || p;
          if (!target.speed) continue;
          const dx = p.x - player.x, dz = p.z - player.z;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d >= PLAYER_VEER_DIST) continue;
          const h = headingOf(p);
          let nx, nz;
          if (d < 1e-6) { nx = h.z; nz = -h.x; }
          else { nx = dx / d; nz = dz / d; }
          // Side sign: keep to the side the walker is already passing
          // on; exactly head-on, step to the walker's right.
          const cross = h.x * nz - h.z * nx;
          const side = cross > 0.05 ? -1 : (cross < -0.05 ? 1 : -1);
          const tx = -nz * side, tz = nx * side;
          if (d < PLAYER_SEP) {
            const overlap = PLAYER_SEP - d;
            applyPush(target, nx * overlap + tx * overlap * 0.9, nz * overlap + tz * overlap * 0.9);
          } else if (dt > 0 && h.x * -nx + h.z * -nz > 0.55) {
            // Still outside arm's length but heading at the player:
            // drift sideways early so the pass reads as a person
            // stepping around, not a last-frame shove.
            const falloff = 1 - (d - PLAYER_SEP) / (PLAYER_VEER_DIST - PLAYER_SEP);
            const nudge = 1.1 * dt * Math.max(0, falloff);
            applyPush(target, tx * nudge, tz * nudge);
          }
        }
      }
    }
  }
  }
}
// A spawn point clear of every obstacle: resample inside the bounds
// until the point is clear. A few tries is always enough for the
// small obstacle lists a room passes in.
function clearSpawn(bounds, lane, obstacles) {
  const b = bounds || { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
  let x = 0, z = 0;
  for (let i = 0; i < 24; i++) {
    if (lane && lane.axis === 'z') { x = lane.fixed; z = lane.min + Math.random() * (lane.max - lane.min); }
    else if (lane) { x = lane.min + Math.random() * (lane.max - lane.min); z = lane.fixed; }
    else { x = b.minX + Math.random() * (b.maxX - b.minX); z = b.minZ + Math.random() * (b.maxZ - b.minZ); }
    if (!pointInObstacles(x, z, obstacles)) return { x, z };
  }
  return { x, z };
}

export function makePedestrian(opts) {
  try {
    const o = opts || {};
    // The terminal passes furniture the crowd must walk around (see
    // home.js buildTerminal): pick a spawn point clear of it first, so
    // nobody starts inside a bench or a desk. Both build paths below
    // honour an explicit o.x / o.z, so the same point is used whether
    // the person comes out rigged or primitive.
    if (o.obstacles && o.x === undefined && o.z === undefined) {
      const spot = clearSpawn(o.bounds, o.lane, o.obstacles);
      o.x = spot.x; o.z = spot.z;
    }
    // A follower spawns at the leader's side, not on top of the leader:
    // the leader-follow step in updatePedestrian only moves it there on
    // the first frame, so before that the pair reads as two people in
    // the same spot (and a standing group never moves at all, so it
    // stays that way). Offset o.x / o.z here so both the rigged build
    // and the primitive build below start at the side spot.
    if (o.leader && o.latOffset && o.x !== undefined && o.z !== undefined) {
      const hd = o.heading !== undefined ? o.heading : (o.leader.heading || 0);
      o.x += Math.cos(hd) * o.latOffset;
      o.z += -Math.sin(hd) * o.latOffset;
    }
    // Realistic people first: if a rigged crowd model is loaded, build a
    // real person from it (proper proportions, real walk cycle). If the
    // models are not loaded yet, build the primitive figure below and
    // queue it for an upgrade to a rigged clone when they arrive.
    try {
      const rigged = makeRiggedPerson(o);
      if (rigged) { rigged.baseY = o.baseY || 0; rigged.obstacles = o.obstacles || null; rigged.latOff = 0; return rigged; }
    } catch (e) { /* fall through to the primitive figure */ }
    // Age is a decade (20s, 30s, 40s, 50s), shared with the rigged
    // crowd (crowd.js pickAge/ageTraits): it sets the walk speed, the
    // chance of grey hair and a slight height change, so the crowd
    // spans the ages and a person keeps the same age through an upgrade.
    const age = o.age || pickAge();
    const traits = ageTraits(age);
    const coat = o.coat !== undefined ? o.coat : Math.random() < 0.55;
    const phone = o.phone || false;
    const pockets = o.pockets || false;
    const shoulderBag = o.shoulderBag || false;
    const bags = o.bags || 0;
    // Ethnicity + body type, the same as the rigged crowd: the primitive
    // is only a stand-in until the models load, but it already carries
    // the person's look and body, so the upgrade to a rigged clone keeps
    // the same skin tone, hair, clothes, height and build. Grey hair is
    // rolled into the look (not a separate colour) so the upgrade keeps
    // it too.
    const look = o.look || pickLook();
    if (!o.look && Math.random() < traits.grey) look.hair = 0x8a8a8a;
    const bodyType = o.body || pickBodyType();
    // Pace by age, with a random factor so no two people share a speed:
    // 20s walk briskly (1.3-1.65 m/s), 30s at a normal pace (1.05-1.35),
    // 40s slightly slower (0.9-1.2), 50s slowest (0.7-1.0). A phone
    // slows the walker down.
    let speed = o.speed;
    if (speed === undefined) {
      speed = traits.speedMin + Math.random() * (traits.speedMax - traits.speedMin);
    }
    if (phone) speed *= 0.75;
    const ageH = traits.height;
    const scale = o.scale !== undefined ? o.scale : bodyType.height * ageH * (0.98 + Math.random() * 0.04);
    const width = o.width !== undefined ? o.width : bodyType.width;
    const coatColor = o.coatColor !== undefined ? o.coatColor : look.shirt;
    const legColor = o.legColor !== undefined ? o.legColor : look.pants;
    const hairColor = look.hair;
    const skinColor = o.skinColor !== undefined ? o.skinColor : look.skin;

    const g = new THREE.Group();
    // Hidden until it upgrades to a rigged person: a boxy primitive
    // figure must never be visible in the game, not even for a frame.
    // The upgrade (queueUpgrade / processUpgradeQueue) swaps this group
    // for a rigged clone the moment the crowd models load; if the
    // models never load, the person stays hidden rather than standing
    // in the game as a cardboard figure.
    g.visible = false;
    const bodyMat = new THREE.MeshStandardMaterial({ color: coatColor, roughness: 0.9 });
    const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.8 });
    const legMat = new THREE.MeshStandardMaterial({ color: legColor, roughness: 0.9 });
    // A coat is a longer body (shoulders to knees); a jacket is shorter.
    const bodyH = coat ? 0.95 : 0.68;
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.44 * width, bodyH, 0.28), bodyMat);
    body.position.y = coat ? 0.95 : 1.08; g.add(body);
    // Head in a group so it can tilt down (phone users look at the phone).
    const headGroup = new THREE.Group();
    headGroup.position.y = 1.5;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), skinMat);
    head.position.y = 0.12; headGroup.add(head);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), new THREE.MeshStandardMaterial({ color: hairColor, roughness: 0.95 }));
    hair.scale.set(1, 0.65, 1); hair.position.set(0, 0.2, -0.02); headGroup.add(hair);
    if (phone) headGroup.rotation.x = 0.45; // head down, looking at the phone
    g.add(headGroup);
    const legL = new THREE.Group(); legL.position.set(-0.11, 0.78, 0);
    const legLm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), legMat);
    legLm.position.y = -0.36; legL.add(legLm); g.add(legL);
    const legR = new THREE.Group(); legR.position.set(0.11, 0.78, 0);
    const legRm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.14), legMat);
    legRm.position.y = -0.36; legR.add(legRm); g.add(legR);
    const armL = new THREE.Group(); armL.position.set(-0.27 * width, 1.36, 0);
    const armLm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.1), bodyMat);
    armLm.position.y = -0.26; armL.add(armLm); g.add(armL);
    const armR = new THREE.Group(); armR.position.set(0.27 * width, 1.36, 0);
    const armRm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.55, 0.1), bodyMat);
    armRm.position.y = -0.26; armR.add(armRm); g.add(armR);
    // A phone in the right hand, held up in front of the chest.
    let phoneMesh = null;
    if (phone) {
      armR.rotation.x = -1.0; armR.rotation.z = -0.25;
      phoneMesh = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 0.02), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.5 }));
      phoneMesh.position.set(0, -0.55, 0.06); armR.add(phoneMesh);
    }
    // Shopping bags in the hand(s): bright colours, hanging from the hand.
    const bagMeshes = [];
    const bagCount = bags;
    if (bagCount >= 1) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.08), new THREE.MeshStandardMaterial({ color: pick(PED_BAGS), roughness: 0.8 }));
      b.position.set(0, -0.68, 0); armL.add(b); bagMeshes.push(b);
    }
    if (bagCount >= 2) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.08), new THREE.MeshStandardMaterial({ color: pick(PED_BAGS), roughness: 0.8 }));
      b.position.set(0, -0.68, 0); armR.add(b); bagMeshes.push(b);
    }
    // A bag over the shoulder, on the hip.
    if (shoulderBag) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.35, 0.08), new THREE.MeshStandardMaterial({ color: 0x4a3222, roughness: 0.85 }));
      b.position.set(0.26 * width, 0.95, 0); g.add(b);
    }
    // Hands in pockets: both arms hang straight, no swing.
    if (pockets) { armL.rotation.x = 0; armR.rotation.x = 0; }
    g.scale.set(scale, scale, scale);
    // A slight forward stoop for older walkers (40s a little, 50s more).
    if (traits.stoop) g.rotation.x = traits.stoop;

    const heading = o.heading !== undefined ? o.heading : Math.random() * Math.PI * 2;
    const bounds = o.bounds || { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
    const lane = o.lane || null; // { axis: 'x'|'z', fixed, min, max }
    // A lane walker starts spread along the lane, not bunched at one
    // end: for a z lane the walker moves along z at x = fixed, for an
    // x lane along x at z = fixed. The old init always spread along x
    // and put z at fixed, so a z-lane crowd (the mission road drive,
    // the trek) teleported to the far end of its lane on the first
    // frame and the street the player drove through looked empty.
    let startX, startZ;
    if (lane && lane.axis === 'z') {
      startX = lane.fixed;
      startZ = lane.min + Math.random() * (lane.max - lane.min);
    } else if (lane) {
      startX = lane.min + Math.random() * (lane.max - lane.min);
      startZ = lane.fixed;
    } else {
      startX = bounds.minX + Math.random() * (bounds.maxX - bounds.minX);
      startZ = bounds.minZ + Math.random() * (bounds.maxZ - bounds.minZ);
    }
    if (o.x !== undefined) startX = o.x;
    if (o.z !== undefined) startZ = o.z;
    const person = {
      group: g, legL, legR, armL, armR, headGroup, bagMeshes,
      phone, pockets, bags: bagCount, age, idle: !!o.idle,
      heading, bounds, lane, look, body: bodyType,
      obstacles: o.obstacles || null,
      latOff: 0,
      skinColor, hairColor, coatColor, legColor,
      x: startX,
      z: startZ,
      speed, phase: Math.random() * 6.28,
      baseY: o.baseY || 0,
      leader: o.leader || null, latOffset: o.latOffset || 0
    };
    snapLaneHeading(person);
    // Queue this primitive for an upgrade to a rigged person when the
    // crowd models finish loading.
    try { queueUpgrade(person); } catch (e) { /* ignore */ }
    return person;
  } catch (e) { return null; }
}

// Walk a pedestrian one step. A follower walks with its leader (same
// speed and heading, offset to the side) but keeps its own limb phase,
// so a group walks together without marching in lockstep. A free walker
// crosses the space and wraps to the opposite edge when it leaves, so
// the crowd keeps entering and leaving like the video. A lane walker
// stays on its sidewalk and wraps at the ends.
export function updatePedestrian(p, dt) {
  if (!p || !p.group) return;
  // Try to upgrade any primitive pedestrians to rigged models, now
  // that the models may have finished loading.
  try { processUpgradeQueue(); } catch (e) { /* ignore */ }
  const oldX = p.x, oldZ = p.z;
  snapLaneHeading(p);
  if (p.leader) {
    const l = p.leader;
    const lx = Math.cos(l.heading), lz = -Math.sin(l.heading); // lateral
    const sx = Math.sin(l.heading), sz = Math.cos(l.heading); // along heading
    // The follower stands at the leader's side. If that spot is inside
    // a parked car, tree or lamp, fall behind the leader (single file)
    // instead, and if that is blocked too, try the leader's other side.
    // The fallback steps are the group spacing plus 0.25 m of clear-
    // ance, not the spacing itself: a tree box is 0.55 m half wide, the
    // same as the spacing, so a fallback at exactly the spacing lands
    // on the box edge (which still counts as inside) and the follower
    // would revert onto its leader. Any of these keeps the group
    // together and out of the furniture.
    let nx = l.x + lx * p.latOffset, nz = l.z + lz * p.latOffset;
    if (p.obstacles && obstacleAt(nx, nz, p.obstacles)) {
      const fb = (Math.abs(p.latOffset) || 0.55) + 0.25;
      // Behind the leader, but still on this follower's own side: two
      // followers of one leader must not share one behind spot, or
      // they stand on top of each other there instead of at the side.
      nx = l.x - sx * fb + lx * p.latOffset; nz = l.z - sz * fb + lz * p.latOffset;
      if (obstacleAt(nx, nz, p.obstacles)) {
        // Single file directly behind the leader. The leader's
        // other side is where the sibling follower stands, so
        // falling back there put the two followers 0.25 m apart
        // whenever both fallbacks fired beside the same parked car.
        const bx = l.x - sx * fb, bz = l.z - sz * fb;
        if (!obstacleAt(bx, bz, p.obstacles)) { nx = bx; nz = bz; }
      }
    }
    p.x = nx; p.z = nz;
    p.heading = l.heading;
    p.speed = l.speed;
  } else {
    p.x += Math.sin(p.heading) * p.speed * dt;
    p.z += Math.cos(p.heading) * p.speed * dt;
    if (p.lane) {
      const ln = p.lane;
      if (ln.axis === 'x') {
        if (p.x > ln.max) p.x = ln.min;
        if (p.x < ln.min) p.x = ln.max;
        p.z = ln.fixed + (p.latOff || 0);
      } else {
        if (p.z > ln.max) p.z = ln.min;
        if (p.z < ln.min) p.z = ln.max;
        p.x = ln.fixed + (p.latOff || 0);
      }
    } else {
      const b = p.bounds;
      if (p.x > b.maxX) p.x = b.minX;
      if (p.x < b.minX) p.x = b.maxX;
      if (p.z > b.maxZ) p.z = b.minZ;
      if (p.z < b.minZ) p.z = b.maxZ;
    }
  }
  // Furniture and street objects the crowd must walk around: if this
  // step (or the leader's step, for a follower) would land inside a
  // desk, bench, pillar, parked car, tree or lamp, stay where you are.
  // A free walker turns away, so the crowd flows around the furniture
  // instead of through it. A lane walker sidesteps around it instead:
  // the lane clamp would undo a plain sidestep next frame, so the
  // offset lives in p.latOff, which the clamp honours, and it eases
  // back to the lane once the way ahead is clear. The upgrade in
  // crowd.js keeps p.obstacles on the person, so this survives the
  // swap from a primitive figure to a rigged one.
  const hitBox = p.obstacles ? obstacleAt(p.x, p.z, p.obstacles) : null;
  if (hitBox) {
    p.x = oldX; p.z = oldZ;
    if (!p.leader && !p.lane && obstacleAt(oldX, oldZ, p.obstacles)) {
      // Already inside a box (separation pushed him in): walk out
      // through the nearest edge instead of turning on the spot
      // inside it forever.
      const b = obstacleAt(oldX, oldZ, p.obstacles);
      const dl = oldX - b.minX, dr = b.maxX - oldX, dn = oldZ - b.minZ, ds = b.maxZ - oldZ;
      const m = Math.min(dl, dr, dn, ds);
      if (m === dl) p.x = b.minX - 0.05;
      else if (m === dr) p.x = b.maxX + 0.05;
      else if (m === dn) p.z = b.minZ - 0.05;
      else p.z = b.maxZ + 0.05;
    }
    else if (!p.leader && !p.lane) p.heading += Math.PI + (Math.random() - 0.5) * 1.2;
    else if (!p.leader && p.lane) {
      // Sidestep to the far edge of the box on the walker's own side,
      // so the next step clears it: the side away from the box centre,
      // or the lane's outward side when the walker is dead centre on
      // it (a tree planted on the lane). If that edge is itself inside
      // another box, try the other side; if both are blocked, stay put
      // this frame and try again (the streets always leave a gap).
      const isX = p.lane.axis === 'x';
      const lat = isX ? oldZ : oldX;
      const lo = isX ? hitBox.minZ : hitBox.minX;
      const hi = isX ? hitBox.maxZ : hitBox.maxX;
      const centre = (lo + hi) / 2;
      let side = lat >= centre ? 1 : -1;
      if (Math.abs(lat - centre) < 0.05) side = p.lane.outward || (p.lane.fixed >= 0 ? 1 : -1);
      const fixed = p.lane.fixed;
      for (const s of [side, -side]) {
        const edge = s > 0 ? hi + 0.1 : lo - 0.1;
        const next = Math.max(-SEP_LATOFF_MAX, Math.min(SEP_LATOFF_MAX, edge - fixed));
        // A capped offset that cannot reach the far edge must not
        // be accepted: it lands beside the obstacle instead of
        // clear of it, which put a sidewalk walker inside the
        // substation yard beside the control room (user
        // 2026-12-13). Stay put this frame and try again.
        if (Math.abs(next - (edge - fixed)) > 0.01) continue;
        const tx = isX ? oldX : fixed + next;
        const tz = isX ? fixed + next : oldZ;
        if (!pointInObstacles(tx, tz, p.obstacles)) {
          p.latOff = next;
          // Move out of the box at once, not on the next frame's lane
          // clamp: a stale coordinate with the new offset reads as
          // still inside the tree for a whole frame.
          if (isX) p.z = fixed + next; else p.x = fixed + next;
          break;
        }
      }
    }
  } else if (p.latOff) {
    // Ease back to the lane once the lane itself is clear at this
    // point, so the walker drifts back after passing the parked car
    // or tree instead of staying offset forever. The check is the
    // lane-centre position at the walker's own along-lane coordinate,
    // not a point ahead: a point ahead can be past the lamp while the
    // walker is still alongside it, and easing back then would put
    // the walker inside the lamp.
    let cx, cz;
    if (p.lane && p.lane.axis === 'x') { cx = p.x; cz = p.lane.fixed; }
    else if (p.lane) { cx = p.lane.fixed; cz = p.z; }
    else { cx = p.x + Math.sin(p.heading) * 0.6; cz = p.z + Math.cos(p.heading) * 0.6; }
    if (!pointInObstacles(cx, cz, p.obstacles)) {
      const step = 0.8 * dt;
      p.latOff -= Math.sign(p.latOff) * Math.min(Math.abs(p.latOff), step);
      if (Math.abs(p.latOff) < 0.01) p.latOff = 0;
      if (p.lane) { if (p.lane.axis === 'x') p.z = p.lane.fixed + p.latOff; else p.x = p.lane.fixed + p.latOff; }
    }
  }
  // The limb swing is tied to the walking speed (a brisk walk swings
  // faster than a stroll) and each pedestrian has its own phase, so no
  // two people step together.
  p.phase += dt * p.speed * 4.5;
  if (p.rigged) {
    // A rigged person walks with their own Walk clip, not the primitive
    // limb swing. The Atlas rigs face -z and the Casual rig (Jade)
    // faces +z, so the rotation adds the rig's own faceYaw (PI for
    // Atlas, 0 for Jade) to face the movement direction; a rigged
    // person built without one keeps the old PI.
    updateRiggedPerson(p, dt);
    p.group.position.set(p.x, (p.baseY || 0) + Math.abs(Math.sin(p.phase)) * 0.03, p.z);
    p.group.rotation.y = p.heading + (p.faceYaw !== undefined ? p.faceYaw : Math.PI);
    p.group.rotation.z = 0;
    return;
  }
  p.group.position.set(p.x, (p.baseY || 0) + Math.abs(Math.sin(p.phase)) * 0.03, p.z);
  p.group.rotation.y = p.heading;
  // A slight side-to-side sway, like a real walk.
  p.group.rotation.z = Math.sin(p.phase) * 0.02;
  const swing = Math.sin(p.phase) * 0.55;
  p.legL.rotation.x = swing;
  p.legR.rotation.x = -swing;
  if (p.pockets) {
    p.armL.rotation.x = 0; p.armR.rotation.x = 0; // hands in pockets
  } else if (p.phone) {
    p.armL.rotation.x = -swing * 0.8; // one arm swings, the phone arm stays up
    p.armR.rotation.x = -1.0;
  } else {
    // A bag weighs the arm down: it swings less.
    p.armL.rotation.x = p.bags >= 1 ? -swing * 0.4 : -swing * 0.8;
    p.armR.rotation.x = p.bags >= 2 ? swing * 0.4 : swing * 0.8;
  }
  for (const b of p.bagMeshes) b.rotation.x = Math.sin(p.phase + 0.6) * 0.25;
}

// A group of 2-3 pedestrians walking side by side at the same pace,
// like the pairs and trios in the video (chatting, same slow pace).
// Returns the array; the first is the leader, the rest follow it.
export function makePedestrianGroup(n, opts) {
  const o = opts || {};
  const out = [];
  if (!n || n < 2) return out;
  // Groups stroll: the same slow pace for everyone in the group.
  const speed = o.speed !== undefined ? o.speed : 0.7 + Math.random() * 0.25;
  const heading = o.heading !== undefined ? o.heading : Math.random() * Math.PI * 2;
  const leader = makePedestrian(Object.assign({}, o, { speed, heading }));
  if (!leader) return out;
  out.push(leader);
  for (let i = 1; i < n; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const dist = 0.55 * Math.ceil(i / 2);
    const f = makePedestrian(Object.assign({}, o, { speed, heading, leader, latOffset: side * dist }));
    if (f) out.push(f);
  }
  return out;
}

// Spawn a whole crowd in an area: a mix of singles and groups, with
// varied ages, coats, phones, bags and pockets, walking in different
// directions at different paces. opts: { count, bounds, lane } - a lane
// makes them walk along a sidewalk, a bounds makes them cross a plaza.
// Returns the array of pedestrians (add each .group to the scene).
export function makeCrowd(opts) {
  const o = opts || {};
  const count = o.count || 10;
  const out = [];
  let i = 0;
  while (i < count) {
    const r = Math.random();
    if (r < 0.3 && count - i >= 2) {
      // A pair or a trio, side by side.
      const n = Math.random() < 0.6 ? 2 : 3;
      const grp = makePedestrianGroup(n, o);
      for (const p of grp) out.push(p);
      i += grp.length;
    } else {
      const q = Math.random();
      const p = makePedestrian(Object.assign({}, o, {
        phone: q < 0.14,
        pockets: q >= 0.14 && q < 0.28,
        bags: q >= 0.28 && q < 0.42 ? 1 : q >= 0.42 && q < 0.48 ? 2 : 0,
        shoulderBag: q >= 0.48 && q < 0.6
      }));
      if (p) out.push(p);
      i++;
    }
  }
  return out;
}
