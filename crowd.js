// THE LAST SIGNAL - realistic crowd: background people built from
// rigged models, with variation so they are not identical clones. The
// models are loaded once, shared across the whole game, and cloned per
// person with a proper skinned-mesh clone (each clone gets its own
// skeleton and AnimationMixer, so every person walks with their own
// phase). People built before the models finish loading start as the
// old primitive figure and are upgraded to a rigged clone when the
// models arrive, so the crowd is never blocked on a download.
//
// Two model sets: the street crowd are realistic Ara 3D Gen humans
// (ARA_DEFS, MIT, MakeHuman-based, GLB with animations), six base
// people - three men and three women, Black and Saxon mixed, everyday
// clothes - slimmed for phones (see models/ara/README.md). Uniformed
// role people (police, substation security guards, navy sailors) are
// Ara humans generated already wearing the uniform (UNIFORM_DEFS), so
// the uniform is baked in and never recoloured. Staff and vendors
// whose clothes must be an exact colour (doctor coat, apron) and
// everyone who sits (the symposium audience) stay on the Quaternius
// rigs (CROWD_DEFS), whose palette can be recoloured to the role
// colour and whose seated pose is measured.
// Main characters (Jade, Caleb, Nurse, Walter, the player) are
// untouched. Quaternius models: CC0, see models/rigged/SOURCES.md.
import * as THREE from 'three';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';

// The civilian rigged models, with the role each plays in the crowd.
// Two men (Matt, Sam) and two women (Casual Female, Lis) give variety.
// sitThighL/R and sitShinL/R are the seated-pose angles (degrees about
// each leg bone's local X axis) for that model's rig: the Matt/Lis/Sam
// rigs share one set, while Jade's rig has different rest rotations on
// its legs (left -166 deg, right +129 deg about X), so her legs need
// different deltas to end up symmetric. Her thigh deltas are NEGATIVE:
// her leg bones' local X axes map opposite to the Atlas rigs, so the
// old positive deltas (70/130) swung her thighs backward, knees about
// 0.25 m behind the hips, and every Jade sitter in the symposium read
// as facing backward. Measured in the harness (diag-r44-audience-
// facing): -60/-90 puts both knees about 0.16-0.18 m forward of the
// hips, matching the Atlas sitters, feet near the floor, hands on the
// lap. Angles measured in Node from the model files; see
// makeSeatedPerson.
// CROWD_DEFS height is the model's real height in scene units (the
// raw geometry height times the model's root __fit scale), used as the
// denominator when normalising the crowd to the target height. Do not
// set these to the target height: a smaller denominator makes the
// crowd taller. Measured: caleb-alt 1.34, jade 1.89, nurse 1.53,
// walter 1.36. The crowd is normalised to 1.68 m in makePerson.
const CROWD_DEFS = [
  { file: 'models/rigged/caleb-alt-civilian.glb', sex: 'm', height: 1.34 },
  { file: 'models/rigged/jade-rigged.glb', sex: 'f', height: 1.89, sitThighL: -60, sitThighR: -90, sitShinL: -70, sitShinR: -90, sitShoulder: 45, sitHipsY: 0.47 },
  { file: 'models/rigged/nurse-rigged.glb', sex: 'f', height: 1.53 },
  { file: 'models/rigged/walter-rigged.glb', sex: 'm', height: 1.36 }
];
// The realistic street crowd: Ara 3D Gen humans (ara3d 0.28.0, MIT),
// six base people, low detail, slimmed for phones (gltfpack -si 0.2,
// morph targets and normal maps stripped, textures 256px). Measured
// in Node (diag-ara-measure): m1 1.86 m tee and jeans, m2 1.75 m suit,
// m3 2.00 m suit, f1 1.63 m braids and casual suit, f2 1.63 m dress,
// f3 1.78 m ponytail and casual suit; all face +Z with feet at y=0,
// Walk 1.07 s and Idle 3.20 s clips, plus talk/phone/texting/sit
// clips. Heights are measured from the files at load time (def.height
// is left unset), not hardcoded, so a re-export stays correct. The
// Ara models already have real faces, eyes, hair and fingers, so the
// procedural face features and fingers are skipped for them (see
// makeRiggedPerson). Their outfits are photo textures, so they are
// NOT recoloured by applyLook: the variety is the six baked people
// plus body type, age and height scaling.
const ARA_DEFS = [
  { file: 'models/ara/crowd-m1.glb', sex: 'm', ara: true },
  { file: 'models/ara/crowd-m2.glb', sex: 'm', ara: true },
  { file: 'models/ara/crowd-m3.glb', sex: 'm', ara: true },
  { file: 'models/ara/crowd-f1.glb', sex: 'f', ara: true },
  { file: 'models/ara/crowd-f2.glb', sex: 'f', ara: true },
  { file: 'models/ara/crowd-f3.glb', sex: 'f', ara: true }
];
// Uniformed role people, generated already wearing the uniform so the
// exact colours are baked in (the old reason officers and guards
// stayed on the blocky Quaternius rigs was that Ara outfits cannot be
// recoloured; generating the figure in uniform avoids that). Police:
// Ara "Police Officer (USA)" preset, navy uniform shirt and trousers,
// cap, gold badge, nameplate and epaulettes, man and woman. Security:
// Ara "Security Guard" preset, near-black uniform, cap, silver badge,
// earpiece and boots (no SECURITY lettering, so the guard kit still
// adds the chest patch). Sailor: white dress uniform with a navy neck
// scarf and white cap. Same slimming pipeline as the crowd set,
// measured heights include the cap, all face +Z with feet at y=0.
// The role tag keeps these out of the street crowd pool: a civilian
// must never spawn in a police uniform, and an officer must never
// spawn as a civilian.
const UNIFORM_DEFS = [
  { file: 'models/ara/police-m1.glb', sex: 'm', ara: true, role: 'police' },
  { file: 'models/ara/police-f1.glb', sex: 'f', ara: true, role: 'police' },
  { file: 'models/ara/security-m1.glb', sex: 'm', ara: true, role: 'security' },
  { file: 'models/ara/sailor-m1.glb', sex: 'm', ara: true, role: 'sailor' }
];
// Clear 3D facial features for a crowd person, same as the main
// characters (game.js): the Face texture does not read from the front,
// and the Atlas models have no Face mesh at all, so the face looks
// blank. These sit on the face surface and move with the Head bone.
// Positions are in Head-bone local space, measured from the head
// geometry in Node. Sizes are given in world metres and divided by
// totalScale (Head bone scale x rig scale) because a Head-bone child is
// shrunk by both. Layouts: jade uses the Casual Face mesh; caleb and
// nurse use the Atlas head bounds, and flipZ mirrors them onto the -Z
// side: measured in Node, the Atlas models face -Z in their own space
// (nose tip Head-local z -0.256 Caleb, -0.266 Nurse), so the old +Z
// layouts put every feature on the back of the head. Walter (Sam) is
// an Atlas male like Matt, so he uses the caleb layout.
const CROWD_FACE_LAYOUTS = {
  jade: { cx: 0.001, eyeX: 0.155, eyeY: 0.513, eyeZ: 0.48, noseY: 0.44, noseZ: 0.50, mouthY: 0.36, mouthZ: 0.46, browY: 0.56, browZ: 0.47 },
  caleb: { cx: 0, eyeX: 0.11, eyeY: 0.30, eyeZ: 0.23, noseY: 0.21, noseZ: 0.25, mouthY: 0.10, mouthZ: 0.24, browY: 0.37, browZ: 0.25, flipZ: true },
  nurse: { cx: 0, eyeX: 0.11, eyeY: 0.36, eyeZ: 0.26, noseY: 0.27, noseZ: 0.28, mouthY: 0.16, mouthZ: 0.28, browY: 0.43, browZ: 0.29, flipZ: true }
};
const CROWD_FACE_LAYOUT_BY_FILE = {
  'models/rigged/jade-rigged.glb': 'jade',
  'models/rigged/caleb-alt-civilian.glb': 'caleb',
  'models/rigged/nurse-rigged.glb': 'nurse',
  'models/rigged/walter-rigged.glb': 'caleb'
};
// Shared face and finger materials (same for everyone). The nose,
// mouth and fingers are MeshBasicMaterial in bright tones so they stay
// readable in dim light: the old skin-tone standard materials went
// dark in the mansion and the hands still read as mittens. The nose is
// a lighter skin tone than any face so it reads as a nose, and the
// mouth is a bright red so it reads as lips.
const _crowdFaceWhite = new THREE.MeshBasicMaterial({ color: 0xf5efe2 });
const _crowdFaceDark = new THREE.MeshBasicMaterial({ color: 0x0d0603 });
const _crowdFaceIris = new THREE.MeshBasicMaterial({ color: 0x8a5a28 });
const _crowdFaceRing = new THREE.MeshBasicMaterial({ color: 0x1a0f06 });
const _crowdFaceMouth = new THREE.MeshBasicMaterial({ color: 0x8a2a20 });
const _crowdNoseMat = new THREE.MeshBasicMaterial({ color: 0x8a5a3a });
const _crowdFaceLid = new THREE.MeshBasicMaterial({ color: 0x8a5a3a });
const _crowdFingerMat = new THREE.MeshBasicMaterial({ color: 0xd9a986 });
// Skin-matched materials for the nose, lid and fingers: the fixed
// mid-brown above read wrong on deep and fair skin alike (a pale nose
// on a dark face, a dark nose on a fair face), so each skin tone gets
// its own cached material and the features blend with the person.
const _skinMatCache = new Map();
function skinMat(hex) {
  if (!_skinMatCache.has(hex)) _skinMatCache.set(hex, new THREE.MeshBasicMaterial({ color: hex }));
  return _skinMatCache.get(hex);
}
function addCrowdFaceFeatures(headBone, totalScale, layout, skinHex, fitScale) {
  if (!headBone || !totalScale || totalScale <= 0 || !layout) return;
  try {
    // The nose and lid wear the person's own skin tone, so they blend
    // with the face instead of standing out lighter or darker.
    const noseMat = (skinHex !== undefined && skinHex !== null) ? skinMat(skinHex) : _crowdNoseMat;
    const lidMat = (skinHex !== undefined && skinHex !== null) ? skinMat(skinHex) : _crowdFaceLid;
    // The Head bone sits under the __fit node, so a Head child's true
    // world scale is totalScale times fitScale (0.591 Casual, 0.89
    // Atlas). Sizes use wf() so they render at their true world size
    // instead of 0.59-0.89 of it.
    const wf = (worldSize) => worldSize / (totalScale * (fitScale || 1));
    // flipZ mirrors the features onto the -Z side for the Atlas
    // models (see the layout note): their faces are on -Z.
    const zs = layout.flipZ ? -1 : 1;
    const grp = new THREE.Group();
    for (const sx of [-1, 1]) {
      // Real eye: a white eyeball with a warm brown iris, a dark
      // limbic ring, a black pupil and a catchlight, plus a skin lid
      // above so it reads as an almond slit, not a googly white ball
      // with a black dot. Round 3: the old 0.011 m iris was about
      // 6 px at 3 m and read as a dark mark, so the eye is larger
      // (0.019 m white, 0.0155 m bright brown iris, about 8 px) and
      // the lid is a single thin skin strip just above the iris top.
      // Same sizes as makeRealEye in player.js; keep them in step.
      const eye = new THREE.Group();
      const white = new THREE.Mesh(new THREE.SphereGeometry(wf(0.019), 12, 10), _crowdFaceWhite);
      white.userData.keepAlive = true;
      eye.add(white);
      const ring = new THREE.Mesh(new THREE.CircleGeometry(wf(0.0165), 16), _crowdFaceRing);
      ring.position.z = wf(0.0195);
      ring.userData.keepAlive = true;
      eye.add(ring);
      const iris = new THREE.Mesh(new THREE.CircleGeometry(wf(0.0155), 16), _crowdFaceIris);
      iris.position.z = wf(0.0205);
      iris.userData.keepAlive = true;
      eye.add(iris);
      const pupil = new THREE.Mesh(new THREE.CircleGeometry(wf(0.005), 12), _crowdFaceDark);
      pupil.position.z = wf(0.0215);
      pupil.userData.keepAlive = true;
      eye.add(pupil);
      const shine = new THREE.Mesh(new THREE.CircleGeometry(wf(0.0028), 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      shine.position.set(wf(0.004), wf(0.005), wf(0.023));
      shine.userData.keepAlive = true;
      eye.add(shine);
      const lidTop = new THREE.Mesh(new THREE.BoxGeometry(wf(0.040), wf(0.005), wf(0.004)), lidMat);
      lidTop.position.set(0, wf(0.016), wf(0.021));
      lidTop.userData.keepAlive = true;
      eye.add(lidTop);
      eye.position.set(layout.cx + sx * layout.eyeX, layout.eyeY, zs * layout.eyeZ);
      if (zs < 0) eye.rotation.y = Math.PI;
      eye.userData.keepAlive = true;
      grp.add(eye);
      // Eyebrows, sized to the face: the old 0.07 m brow was wider
      // than half the face and read as a black bar.
      const brow = new THREE.Mesh(new THREE.BoxGeometry(wf(0.05), wf(0.012), wf(0.010)), _crowdFaceDark);
      brow.position.set(layout.cx + sx * layout.eyeX, layout.browY, zs * (layout.browZ + wf(0.01)));
      brow.userData.keepAlive = true;
      grp.add(brow);
    }
    // Nose: a small tip sphere plus a short bridge, skin-coloured.
    // The old 0.06 x 0.09 m box was twice a real nose and would have
    // read as a block once the flip put it on the face.
    const noseTip = new THREE.Mesh(new THREE.SphereGeometry(wf(0.011), 10, 8), noseMat);
    noseTip.scale.set(1, 0.85, 1);
    noseTip.position.set(layout.cx, layout.noseY, zs * (layout.noseZ + wf(0.008)));
    noseTip.userData.keepAlive = true;
    grp.add(noseTip);
    const noseBridge = new THREE.Mesh(new THREE.BoxGeometry(wf(0.009), wf(0.020), wf(0.009)), noseMat);
    noseBridge.position.set(layout.cx, layout.noseY + wf(0.012), zs * (layout.noseZ + wf(0.002)));
    noseBridge.userData.keepAlive = true;
    grp.add(noseBridge);
    // Mouth, sized to the face: the old 0.12 m wide mouth was wider
    // than the face itself.
    const mouth = new THREE.Mesh(new THREE.BoxGeometry(wf(0.05), wf(0.010), wf(0.012)), _crowdFaceMouth);
    mouth.position.set(layout.cx, layout.mouthY, zs * (layout.mouthZ + wf(0.01)));
    mouth.userData.keepAlive = true;
    grp.add(mouth);
    grp.userData.keepAlive = true;
    headBone.add(grp);
  } catch (e) { /* face features are cosmetic; never break the crowd */ }
}
// Fingers on a crowd person's hands. The hands are solid mitten blocks:
// the Casual models have Fist bones and no finger bones, and the Atlas
// models have finger bones but the hand geometry is one continuous
// block across the finger region (measured: no gaps in the X histogram
// of the finger-region vertices), so the finger bones only deform a
// mitten. These light skin-tone boxes extend past the hand so it reads
// as fingers, not a mitten. They are children of the hand bone so they
// move with the arm and the Walk animation. Positions are in the hand
// bone's local space. Sizes are world metres divided by fitScale x
// rigScale: a bone child is shrunk by the __fit node (0.591 Casual,
// 0.890 Atlas) as well as the group scale, so dividing by rigScale
// alone made the old fingers render at 0.59x on Jade and 0.89x on the
// Atlas models, and they vanished into the fist. The fingers are
// MeshBasicMaterial in a light skin tone so they stay bright in dim
// light, and they protrude about 0.09 m past the hand tip. Four 0.03 m
// fingers is the widest that fits either hand with clear gaps; 0.05 m
// fingers would overlap into a solid slab. Atlas finger positions are
// measured from the fingertip bones in LowerArm-local space (wrist Y
// 0.324, fingertips Y 0.49-0.51); the ring finger is interpolated
// between pinky and middle, and the hand is mirrored left/right.
function addCrowdFingers(group, rigScale, fitScale, skinHex) {
  if (!group || !rigScale || rigScale <= 0) return;
  try {
    const fs = (fitScale && fitScale > 0) ? fitScale : 1;
    const w = (worldSize) => worldSize / (fs * rigScale);
    // The fingers wear the person's own skin tone: one fixed light
    // tone read as pale gloves on dark skin.
    const fingerMat = (skinHex !== undefined && skinHex !== null) ? skinMat(skinHex) : _crowdFingerMat;
    for (const side of ['L', 'R']) {
      // Casual (Jade): Fist bones, same layout as the player.
      const fist = findBone(group, ['Fist' + side]);
      if (fist) {
        const thumbSign = side === 'L' ? 1 : -1;
        const grp = new THREE.Group();
        for (let i = 0; i < 4; i++) {
          const finger = new THREE.Mesh(new THREE.BoxGeometry(w(0.03), w(0.22), w(0.03)), fingerMat);
          finger.position.set(0.0075 + (i - 1.5) * w(0.04), 0.31, 0.05);
          finger.userData.keepAlive = true;
          grp.add(finger);
        }
        const thumb = new THREE.Mesh(new THREE.BoxGeometry(w(0.05), w(0.16), w(0.05)), fingerMat);
        thumb.position.set(thumbSign * 0.14, 0.18, 0.08);
        thumb.rotation.z = -thumbSign * 0.5;
        thumb.userData.keepAlive = true;
        grp.add(thumb);
        grp.userData.keepAlive = true;
        fist.add(grp);
        continue;
      }
      // Atlas (Matt, Lis, Sam): LowerArm bone.
      const lowerArm = findBone(group, ['LowerArm' + side]);
      if (!lowerArm) continue;
      const isLeft = side === 'L';
      const fx = isLeft ? [-0.046, -0.012, 0.022, 0.097] : [0.073, 0.032, -0.009, -0.102];
      const fz = isLeft ? 0.01 : 0.03;
      const thumbSign = isLeft ? 1 : -1;
      const grp = new THREE.Group();
      for (const x of fx) {
        const finger = new THREE.Mesh(new THREE.BoxGeometry(w(0.03), w(0.22), w(0.03)), fingerMat);
        finger.position.set(x, 0.49, fz);
        finger.userData.keepAlive = true;
        grp.add(finger);
      }
      const thumb = new THREE.Mesh(new THREE.BoxGeometry(w(0.05), w(0.16), w(0.05)), fingerMat);
      thumb.position.set(isLeft ? 0.159 : -0.164, isLeft ? 0.361 : 0.331, isLeft ? -0.042 : 0.038);
      thumb.rotation.z = -thumbSign * 0.5;
      thumb.userData.keepAlive = true;
      grp.add(thumb);
      grp.userData.keepAlive = true;
      lowerArm.add(grp);
    }
  } catch (e) { /* fingers are cosmetic; never break the crowd */ }
}
let crowdModels = null; // [{ scene, animations, height, sex }] (Quaternius)
let araModels = null; // [{ scene, animations, height, sex, ara: true }] (Ara 3D Gen street crowd)
let uniformModels = null; // [{ scene, animations, height, sex, ara: true, role }] (Ara uniformed role people)
let crowdReadyFlag = false;
let crowdWaiters = [];
const pendingUpgrades = [];
const loader = new GLTFLoader();

function loadOne(def) {
  return Promise.race([
    loader.loadAsync(def.file),
    new Promise((_, reject) => setTimeout(() => reject(new Error('crowd model timed out: ' + def.file)), 30000))
  ]).then(gltf => {
    // Head shrink (Quaternius only): Jade (Casual Female) has an
    // oversized head, and the Atlas models read as chibi, so their
    // heads are shrunk. The Ara models already have realistic head
    // proportions, so they are never shrunk (headScale 1).
    let hasFaceHair = false;
    let headScale = 1;
    if (!def.ara) {
      gltf.scene.traverse(o => { if (o.isMesh && o.material && (o.material.name === 'Face' || o.material.name === 'Hair')) hasFaceHair = true; });
      if (hasFaceHair) {
        gltf.scene.traverse(o => { if (o.isBone && o.name === 'Head') o.scale.setScalar(0.3); });
      } else {
        gltf.scene.traverse(o => { if (o.isBone && o.name === 'Head') o.scale.setScalar(0.6); });
      }
      headScale = hasFaceHair ? 0.3 : 0.6;
    }
    for (const clip of (gltf.animations || [])) {
      clip.tracks = clip.tracks.filter(t => t.name !== 'Head.scale');
    }
    // The __fit scale (0.591 Casual, 0.890 Atlas): a bone child's world
    // size is its local size times __fit times the group scale, so the
    // face and finger helpers divide by it (the old code did not, so
    // Jade's fingers rendered at 0.59x and vanished into the fist).
    let fitScale = 1;
    gltf.scene.traverse(o => { if (o.name === '__fit' && o.scale) fitScale = o.scale.x; });
    // Ground offset: the lowest skinned point of the bind pose, in
    // scene units. Jade's feet sit at the origin, but the Atlas models'
    // feet sit about 0.24 m above it, so without this the Atlas crowd
    // floats about 0.3 m above the floor when scaled. makeRiggedPerson
    // shifts __fit down by this much so the soles rest exactly on y=0.
    // Measured from the skinned bounds (what actually renders), not the
    // raw geometry bounds: Jade 0.0000, Matt 0.2450, Lis 0.2434,
    // Sam 0.2434.
    let groundY = Infinity;
    let topY = -Infinity;
    try {
      gltf.scene.updateMatrixWorld(true);
      const gb = new THREE.Box3();
      gltf.scene.traverse(o => {
        if (!o.isSkinnedMesh) return;
        if (o.skeleton) o.skeleton.update();
        o.computeBoundingBox();
        gb.copy(o.boundingBox).applyMatrix4(o.matrixWorld);
        if (gb.min.y < groundY) groundY = gb.min.y;
        if (gb.max.y > topY) topY = gb.max.y;
      });
    } catch (e) { groundY = 0; }
    if (!isFinite(groundY)) groundY = 0;
    if (!isFinite(topY)) topY = groundY;
    // Real height: the Quaternius defs hardcode it (measured in Node);
    // the Ara defs leave it unset and it is measured here from the
    // skinned bounds, so a re-export stays correct.
    const height = (def.height !== undefined && def.height !== null) ? def.height : (topY - groundY);
    // Capture the Atlas texture image: per-person recolouring repaints
    // the measured palette cells of this image (see ATLAS_CELLS below).
    // The image is read again lazily when a look is applied, so a slow
    // texture load cannot leave the crowd unrecoloured.
    let atlasImage = null;
    try {
      gltf.scene.traverse(o => {
        if (!atlasImage && o.isMesh && o.material && o.material.name === 'Atlas' && o.material.map && o.material.map.image) atlasImage = o.material.map.image;
      });
    } catch (e) { /* ignore */ }
    return {
      scene: gltf.scene, animations: gltf.animations || [], height, sex: def.sex, file: def.file, atlasImage,
      // True for the Ara 3D Gen street crowd, false for the Quaternius
      // role and seated rigs (see the header note).
      ara: !!def.ara,
      // Uniform role ('police', 'security', 'sailor') for the Ara
      // uniformed set, undefined for everyone else.
      role: def.role || null,
      // Head bone scale applied above (0.3 Casual, 0.6 Atlas, 1 Ara):
      // the face features divide their world sizes by headScale x rig
      // scale. Ara people get no procedural face features at all.
      headScale,
      // __fit scale and ground offset, measured above.
      fitScale, groundY,
    // Seated-pose angles for this model's rig (defaults fit the
    // Matt/Lis/Sam rigs; Jade's rig overrides them above). hipsY is the
    // height the hips sit at: each rig's legs are a different length,
    // so the hips sit where the feet reach the floor.
    sit: {
      thighL: def.sitThighL !== undefined ? def.sitThighL : 110,
      thighR: def.sitThighR !== undefined ? def.sitThighR : 110,
      shinL: def.sitShinL !== undefined ? def.sitShinL : -110,
      shinR: def.sitShinR !== undefined ? def.sitShinR : -110,
      shoulder: def.sitShoulder !== undefined ? def.sitShoulder : -25,
      elbow: def.sitElbow !== undefined ? def.sitElbow : -55,
      hipsY: def.sitHipsY !== undefined ? def.sitHipsY : 0.42
      }
    };
  })
    .catch(() => null);
}
// Start loading at import time, so the models are ready by the time the
// player reaches the Terminal crowd. Failures are tolerated: the crowd
// simply stays primitive for the models that did not load. Either set
// loading is enough to start: street people fall back to the
// Quaternius rigs when no Ara model loaded, and role people and
// sitters simply wait for their own set.
export const crowdReadyPromise = Promise.all([...CROWD_DEFS, ...ARA_DEFS, ...UNIFORM_DEFS].map(loadOne)).then(list => {
  const loaded = list.filter(Boolean);
  crowdModels = loaded.filter(m => !m.ara);
  araModels = loaded.filter(m => m.ara && !m.role);
  uniformModels = loaded.filter(m => m.role);
  crowdReadyFlag = loaded.length > 0;
  for (const cb of crowdWaiters) { try { cb(crowdReadyFlag); } catch (e) { /* ignore */ } }
  crowdWaiters = [];
  flushUpgrades();
  return crowdReadyFlag;
}).catch(() => false);
export function crowdReady() { return crowdReadyFlag; }
export function onCrowdReady(cb) {
  if (crowdReadyFlag) { try { cb(true); } catch (e) { /* ignore */ } return; }
  crowdWaiters.push(cb);
}
// Clone a skinned GLTF scene so the clone has its own skeleton (the
// default Object3D.clone shares the original skeleton, so every clone
// would animate together). This mirrors three's SkeletonUtils.clone:
// map original bones to cloned bones, then rebind each skinned mesh.
export function cloneSkinned(source) {
  const clone = source.clone(true);
  const origBones = [], cloneBones = [];
  source.traverse(o => { if (o.isBone) origBones.push(o); });
  clone.traverse(o => { if (o.isBone) cloneBones.push(o); });
  const boneMap = new Map();
  origBones.forEach((b, i) => boneMap.set(b, cloneBones[i]));
  clone.traverse(o => {
    if (!o.isSkinnedMesh) return;
    try {
      const skel = o.skeleton;
      const bones = skel.bones.map(b => boneMap.get(b) || b);
      const newSkel = new THREE.Skeleton(bones, skel.boneInverses);
      o.skeleton = newSkel;
      o.bind(newSkel, o.bindMatrix);
    } catch (e) { /* keep the shared skeleton as a fallback */ }
  });
  // Morph safety: lip-sync and the face controls push jaw/smile
  // morph attributes onto the SHARED model geometry at runtime. A
  // clone made after such a push shares the geometry (so it now
  // carries morph attributes) but not the processed mesh's
  // morphTargetInfluences - and the WebGL2 morph path reads
  // influences.length unguarded, so rendering that clone throws
  // and freezes the canvas. Give every morph-carrying mesh in the
  // clone its influences here, at build time.
  clone.traverse(o => {
    if (!o.isMesh || !o.geometry || !o.geometry.morphAttributes) return;
    const ma = o.geometry.morphAttributes;
    const n = (ma.position || ma.normal || ma.color || []).length;
    if (n > 0 && (!o.morphTargetInfluences || o.morphTargetInfluences.length !== n)) {
      try { o.updateMorphTargets(); } catch (e) { /* keep the clone as-is */ }
    }
  });
  return clone;
}
function pickModel(index, sexWanted, kind) {
  // kind: 'ara' (realistic street crowd), 'quat' (Quaternius role and
  // seated rigs), 'police' / 'security' / 'sailor' (Ara uniformed
  // role people, generated already in uniform), or undefined (street
  // people: Ara first, Quaternius as the fallback when no Ara model
  // loaded, so the crowd is never blocked on the new files). A kind
  // that asked for a set with nothing loaded returns null instead of
  // silently swapping sets: a guard must never become an Ara
  // civilian, an officer must never become a civilian either, and a
  // sitter must never become an Ara rig whose seated pose is not
  // measured.
  let pool;
  if (kind === 'quat') pool = crowdModels || [];
  else if (kind === 'ara') pool = araModels || [];
  else if (kind === 'police' || kind === 'security' || kind === 'sailor') pool = (uniformModels || []).filter(m => m.role === kind);
  else if (index !== undefined && index !== null) pool = crowdModels || [];
  else pool = (araModels && araModels.length) ? araModels : (crowdModels || []);
  if (!pool.length) return null;
  if (index !== undefined && index !== null) return pool[((index % pool.length) + pool.length) % pool.length];
  // Balance the sexes: pick a sex first (50/50), then a loaded model of
  // that sex, so the crowd is never all men or all women even if only
  // some models loaded. Fall back to any loaded model when none of the
  // chosen sex is available. A caller may ask for one sex outright
  // (the substation guards are addressed as gentlemen in the bluff).
  const sex = sexWanted || (Math.random() < 0.5 ? 'm' : 'f');
  const ofSex = pool.filter(m => m.sex === sex);
  const pickFrom = ofSex.length ? ofSex : pool;
  return pickFrom[Math.floor(Math.random() * pickFrom.length)];
}
function findBone(group, names) {
  let found = null;
  group.traverse(o => { if (!found && o.isBone && names.indexOf(o.name) !== -1) found = o; });
  return found;
}
// ---------- Crowd variety: ethnicity and body type ----------
// The crowd is Black and Saxon people mixed, in a range of tones from
// deep brown-black to warm fair beige, so the difference reads at play
// distance. A fair-skinned person is a real person with warm beige
// skin, never a white statue: the rigged models are recoloured with
// these tones, never left as a flat white primitive. Hair, shirt and
// trousers vary too, and every person gets a clearly different height
// and build: tall, short and medium; fat, thin and medium. The variety
// is per person, not per place, so no crowd is segregated by look.
export const SKIN_TONES = [0x2e1a0e, 0x5a3a22, 0x8a5a3a, 0xa06a42, 0xe8c8a8]; // Black and Saxon, deep brown-black to warm fair beige
export const HAIR_COLOURS = [0x141414, 0x3a2418, 0x6a4a2a, 0xc8a848, 0x8a8a8a, 0x6a2a1a];
export const SHIRT_COLOURS = [0x1a1a1a, 0x222f45, 0x5a3a22, 0x8a2a22, 0x2a4a6a, 0x3a5a3a, 0xc8b89a, 0x555555, 0x3a2a4a, 0x2a6a4a, 0xd8b13a, 0xc05a2a, 0x7a2e5a];
export const PANTS_COLOURS = [0x2a4a6a, 0x1a1a1a, 0x3a2a1a, 0x555555, 0x333333, 0x4a3a2a];
// Body types: height is a multiplier on the normalised 1.68 m person
// (nobody above 1.68 m; short about 1.48 m); width is a multiplier on
// the body width (fat about 28% wider, thin about 14% slimmer). The
// spread is deliberate, not subtle: a fat person and a thin person
// standing next to each other read as different body types at a glance.
export const BODY_TYPES = [
  { name: 'tall-thin', height: 1.00, width: 0.88 },
  { name: 'tall', height: 1.00, width: 1.00 },
  { name: 'tall-fat', height: 1.00, width: 1.28 },
  { name: 'medium-thin', height: 1.00, width: 0.86 },
  { name: 'medium', height: 1.00, width: 1.00 },
  { name: 'medium-fat', height: 0.99, width: 1.26 },
  { name: 'short-thin', height: 0.88, width: 0.86 },
  { name: 'short', height: 0.88, width: 1.00 },
  { name: 'short-fat', height: 0.87, width: 1.28 }
];
export function pickBodyType() { return BODY_TYPES[Math.floor(Math.random() * BODY_TYPES.length)]; }
export function pickLook() {
  return {
    skin: SKIN_TONES[Math.floor(Math.random() * SKIN_TONES.length)],
    hair: HAIR_COLOURS[Math.floor(Math.random() * HAIR_COLOURS.length)],
    shirt: SHIRT_COLOURS[Math.floor(Math.random() * SHIRT_COLOURS.length)],
    pants: PANTS_COLOURS[Math.floor(Math.random() * PANTS_COLOURS.length)]
  };
}
// Ages: the crowd spans the 20s, 30s, 40s and 50s, so no crowd is all
// one age. Young adults in their 20s walk briskly with dark hair and
// full height; people in their 30s walk at a normal pace; people in
// their 40s walk slightly slower, a quarter with grey hair, slightly
// shorter; people in their 50s walk slower still, most with grey hair,
// slightly shorter with a slight stoop. Speeds are metres per second;
// grey is the chance the hair is grey; height multiplies the body
// height; stoop is a forward lean in radians on the torso.
export function pickAge() {
  const r = Math.random();
  if (r < 0.30) return '20s';
  if (r < 0.60) return '30s';
  if (r < 0.85) return '40s';
  return '50s';
}
export function ageTraits(age) {
  switch (age) {
    case '20s': return { speedMin: 1.3, speedMax: 1.65, grey: 0, height: 1.0, stoop: 0 };
    case '30s': return { speedMin: 1.05, speedMax: 1.35, grey: 0.05, height: 1.0, stoop: 0 };
    case '40s': return { speedMin: 0.9, speedMax: 1.2, grey: 0.25, height: 0.99, stoop: 0.05 };
    default: return { speedMin: 0.7, speedMax: 1.0, grey: 0.6, height: 0.97, stoop: 0.1 };
  }
}
// Atlas palette cells, measured from the GLB files: the three Atlas
// models (Matt, Lis, Sam) share one 512x512 palette texture, and every
// vertex UV points at the centre of a 16px colour cell, so a whole body
// part is one solid cell. The HAND vertices are all skin, so the cell
// the hands use is the skin cell; the biggest non-skin head cell is the
// hair; the biggest torso cell is the shirt; the biggest leg cell is the
// trousers. Cells are [col, row] on the 16px grid, row 0 at the top:
//   Matt: skin (1,0), hair (2,0), shirt (5,0), pants (3,0)
//   Lis:  skin (1,2) + (9,2), hair (5,2), shirt (4,2), pants (3,2)
//   Sam:  skin (15,0), hair (22,0), shirt (18,0), pants (14,0)
// Palette cells are shared across parts by design (a sleeve can share
// its swatch with the trousers), so repainting a cell recolours every
// part that uses it; the outfit stays coherent. Jade's model has
// separate materials per part (Skin, Face, Hair, Shirt, Pants), so her
// clones are recoloured by material name instead.
//
// Beyond the biggest cell per part, each model wears smaller clothing
// details on their own cells (measured from the GLBs' vertex geometry:
// Sam's cap, sleeve bands, trouser leg panels, shoe bands). Those
// cells are painted with their part's colour too, so a repainted
// person wears one coherent outfit instead of factory-coloured
// leftovers (the substation guards kept a mustard factory cap and
// green trouser panels under their navy uniforms). The black face
// band cells (eyes/brows) stay unpainted on purpose.
const ATLAS_CELLS = {
  'models/rigged/caleb-alt-civilian.glb': { skin: [[1, 0]], hair: [[2, 0], [9, 0]], shirt: [[5, 0], [8, 0], [4, 0]], pants: [[3, 0], [7, 0], [10, 0], [6, 0]] },
  'models/rigged/nurse-rigged.glb': { skin: [[1, 2], [9, 2]], hair: [[5, 2], [0, 2]], shirt: [[4, 2], [2, 2]], pants: [[3, 2], [7, 2], [10, 2], [6, 2]] },
  'models/rigged/walter-rigged.glb': { skin: [[15, 0]], hair: [[22, 0]], shirt: [[18, 0], [17, 0], [20, 0]], pants: [[14, 0], [21, 0], [16, 0], [19, 0]] }
};
const JADE_PART_MATERIALS = { skin: ['Skin', 'Face'], hair: ['Hair'], shirt: ['Shirt'], pants: ['Pants'] };
// The repainted atlas is drawn at 256px (the source is 512, nearest
// neighbour, so the solid palette cells stay exact) to keep texture
// memory down on phones. Looks are cached per (model, skin, hair,
// shirt, pants), so people who roll the same look share one texture.
const TINT_SIZE = 256;
const atlasMatCache = new Map();
const jadeMatCache = new Map();
function hexCss(hex) { return '#' + (hex >>> 0).toString(16).padStart(6, '0'); }
// Repaint the measured palette cells of an atlas image with a look.
// Returns a CanvasTexture, or null when there is no image or no canvas
// (headless): the caller then keeps the original material, so a failed
// recolour never stops the crowd.
export function repaintAtlas(image, modelFile, look) {
  try {
    if (!image || !(image.naturalWidth || image.width) || !(image.naturalHeight || image.height)) return null;
    if (typeof document === 'undefined' || !document.createElement) return null;
    const cells = ATLAS_CELLS[modelFile];
    if (!cells || !look) return null;
    const canvas = document.createElement('canvas');
    canvas.width = TINT_SIZE; canvas.height = TINT_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try { ctx.imageSmoothingEnabled = false; } catch (e) { /* ignore */ }
    ctx.drawImage(image, 0, 0, TINT_SIZE, TINT_SIZE);
    const cellPx = 16 * (TINT_SIZE / 512); // 16px cells on the 512 atlas
    const cellRows = 512 / 16; // palette rows on the 512 atlas
    const paint = (list, colour) => {
      if (!list) return;
      ctx.fillStyle = hexCss(colour);
      for (const [cx, cy] of list) ctx.fillRect(cx * cellPx, cy * cellPx, cellPx, cellPx);
    };
    paint(cells.skin, look.skin);
    paint(cells.hair, look.hair);
    paint(cells.shirt, look.shirt);
    paint(cells.pants, look.pants);
    // Orientation-proof duplicate: paint the same cells again at the
    // row-flipped position (row 31-cy). The texture is uploaded with
    // flipY=false below (proven correct for glTF UVs), but a live
    // check still saw repainted people in white - the signature of
    // flipped sampling - so the look must land whichever way a
    // browser uploads the canvas. The duplicate rows are palette
    // background on every current model (authored cells sit in rows
    // 0-2, duplicates in rows 29-31); a row an authored cell uses is
    // never overwritten, so the correct orientation is untouched.
    const usedRows = new Set();
    for (const part of ['skin', 'hair', 'shirt', 'pants']) for (const [, cy] of (cells[part] || [])) usedRows.add(cy);
    const paintFlipped = (list, colour) => {
      if (!list) return;
      ctx.fillStyle = hexCss(colour);
      for (const [cx, cy] of list) {
        const ry = cellRows - 1 - cy;
        if (!usedRows.has(ry)) ctx.fillRect(cx * cellPx, ry * cellPx, cellPx, cellPx);
      }
    };
    paintFlipped(cells.skin, look.skin);
    paintFlipped(cells.hair, look.hair);
    paintFlipped(cells.shirt, look.shirt);
    paintFlipped(cells.pants, look.pants);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    // Match the GLTF texture this replaces: glTF UVs are authored
    // top-down (v=0 at the top of the image) with repeat wrapping
    // (the models' sampler is REPEAT and their UVs run outside
    // [0,1]). A CanvasTexture defaults to flipY=true and
    // ClampToEdgeWrapping, which mirrored every repainted cell to
    // the palette's white background rows and clamped out-of-range
    // UVs to the white edge - repainted people rendered white.
    tex.flipY = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  } catch (e) { return null; }
}
function atlasImageOf(model) {
  if (!model) return null;
  if (model.atlasImage && (model.atlasImage.naturalWidth || model.atlasImage.width)) return model.atlasImage;
  // The texture may have finished loading after the model entry was made:
  // read the image off the model's own Atlas material.
  let img = null;
  try {
    model.scene.traverse(o => {
      if (!img && o.isMesh && o.material && o.material.name === 'Atlas' && o.material.map && o.material.map.image) img = o.material.map.image;
    });
  } catch (e) { /* ignore */ }
  if (img && (img.naturalWidth || img.width)) { model.atlasImage = img; return img; }
  return null;
}
function getAtlasMaterial(model, look) {
  try {
    const img = atlasImageOf(model);
    if (!img) return null;
    const key = model.file + '|' + look.skin + '|' + look.hair + '|' + look.shirt + '|' + look.pants;
    if (atlasMatCache.has(key)) return atlasMatCache.get(key);
    const tex = repaintAtlas(img, model.file, look);
    if (!tex) return null;
    let base = null;
    model.scene.traverse(o => { if (!base && o.isMesh && o.material && o.material.name === 'Atlas') base = o.material; });
    if (!base) return null;
    const mat = base.clone();
    mat.map = tex;
    mat.needsUpdate = true;
    atlasMatCache.set(key, mat);
    return mat;
  } catch (e) { return null; }
}
function getJadeMaterials(model, look) {
  try {
    const key = model.file + '|' + look.skin + '|' + look.hair + '|' + look.shirt + '|' + look.pants;
    if (jadeMatCache.has(key)) return jadeMatCache.get(key);
    const base = {};
    model.scene.traverse(o => {
      if (o.isMesh && o.material && o.material.name && !base[o.material.name]) base[o.material.name] = o.material;
    });
    const out = {};
    const set = (names, colour) => {
      for (const n of names) {
        if (!base[n]) continue;
        const m = base[n].clone();
        m.color.setHex(colour);
        out[n] = m;
      }
    };
    set(JADE_PART_MATERIALS.skin, look.skin);
    set(JADE_PART_MATERIALS.hair, look.hair);
    set(JADE_PART_MATERIALS.shirt, look.shirt);
    set(JADE_PART_MATERIALS.pants, look.pants);
    if (!Object.keys(out).length) return null;
    jadeMatCache.set(key, out);
    return out;
  } catch (e) { return null; }
}
// Give one cloned person their look: Atlas models get a cached material
// with a repainted palette texture; Jade's model gets cached materials
// recoloured by part name. The source model's own materials are never
// mutated (the clone gets replacement materials), so the main characters
// and other clones are untouched. A failure leaves the original look.
export function applyLook(group, model, look) {
  try {
    if (!group || !model || !look) return;
    if (model.file && model.file.indexOf('jade-rigged') !== -1) {
      const mats = getJadeMaterials(model, look);
      if (!mats) return;
      group.traverse(o => {
        if (o.isMesh && o.material && o.material.name && mats[o.material.name]) o.material = mats[o.material.name];
      });
    } else {
      const mat = getAtlasMaterial(model, look);
      if (!mat) return;
      group.traverse(o => {
        if (o.isMesh && o.material && o.material.name === 'Atlas') o.material = mat;
      });
    }
  } catch (e) { /* a failed recolour must never stop the crowd */ }
}
// Loaded crowd model entries, for tests and for callers that need to
// inspect the models (may be null before the models finish loading).
export function getCrowdModels() { return crowdModels; }
// The loaded realistic street-crowd models (Ara 3D Gen), same shape
// as getCrowdModels, for tests and for callers that need to inspect
// them (may be null before the models finish loading).
export function getAraModels() { return araModels; }
// Whether a model's Atlas texture image has decoded far enough to
// repaint (applyLook silently keeps the original material until it
// has). Callers that build a person the moment the models land - the
// substation guards - can use this to retry the look once the image
// is ready instead of leaving the figure in its factory colours.
export function atlasImageReady(model) {
  try {
    const img = atlasImageOf(model);
    return !!(img && (img.naturalWidth || img.width));
  } catch (e) { return false; }
}
// Build one realistic crowd person from a rigged model. Returns a
// pedestrian-like object matching the shape action.js makePedestrian
// returns (group, x, z, speed, phase, heading, bounds, lane, leader),
// plus rigged fields (mixer, rootBone, rootRest, rigged=true). Returns
// null when no crowd model is loaded yet.
export function makeRiggedPerson(opts) {
  const o = opts || {};
  // Which rig set: an explicit kind wins (guards pass 'security',
  // officers 'police', sailors 'sailor', sitters 'quat'); a person
  // with an explicit coat colour and no kind is a role person whose
  // clothes must be an exact colour (staff, the market vendor), so
  // they stay on the Quaternius rigs whose palette can be recoloured;
  // everyone else is an anonymous street person and gets the
  // realistic Ara rigs, falling back to Quaternius when no Ara model
  // loaded.
  const kind = o.kind || (o.coatColor !== undefined ? 'quat' : undefined);
  const model = pickModel(undefined, o.sex, kind);
  if (!model) return null;
  try {
    const group = cloneSkinned(model.scene);
    group.userData.keepAlive = true;
    // Ethnicity + body type: every crowd person gets their own skin tone,
    // hair and clothes, and a clearly different height and build (fat,
    // thin, tall, short, medium). Callers may pass an explicit look/body
    // to keep a person the same through an upgrade. Age is picked first:
    // it sets the walk speed, the chance of grey hair and a slight
    // height change, so the crowd spans the 20s, 30s, 40s and 50s.
    const age = o.age || pickAge();
    const traits = ageTraits(age);
    const look = o.look || pickLook();
    if (!o.look && Math.random() < traits.grey) look.hair = 0x8a8a8a;
    const body = o.body || pickBodyType();
    // Recolour only the Quaternius rigs: their Atlas palette and
    // Jade materials take a look. The Ara rigs wear baked photo
    // outfits, so applyLook is a no-op for them anyway; the variety
    // there is the six base people plus body type and age.
    if (!model.ara) applyLook(group, model, look);
    // Normalise height to the model's real height, then apply the body
    // type: height on Y, width on X/Z, with a tiny jitter so two people
    // of the same type are not exactly alike. The age height factor
    // (slightly shorter in the 40s and 50s) rides on the same scale.
    // The Walk clip is bone-relative, so the walk cycle is unaffected
    // by the scale.
    const s = (o.scale !== undefined ? o.scale : 1) * (1.68 / model.height) * body.height * traits.height;
    const sj = 0.98 + Math.random() * 0.04;
    group.scale.set(s * body.width, s * sj, s * body.width);
    // Ground the feet (see loadOne): shift the __fit node down by the
    // model's ground offset so the soles rest exactly on y=0. The shift
    // lives inside the group, so the per-frame position.set in
    // action.js cannot overwrite it. Jade's offset is 0, so she is
    // untouched; the Atlas models drop about 0.3 m to the floor.
    if (model.groundY) {
      const fit = group.getObjectByName('__fit');
      if (fit) fit.position.y = -model.groundY;
    }
    group.traverse(m => { m.castShadow = true; });
    // A rigged figure must never be frustum-culled by a stale skinned
    // bounding sphere: the substation guard's marker sprite rendered
    // while his meshes were culled away on the live check (the
    // headless harness has no renderer, so it cannot see this).
    // Every direct build gets the same guard addStaff and the
    // upgrade path already had.
    group.traverse(m => { if (m.isMesh) m.frustumCulled = false; });
    // Walk clip on its own mixer, with a random phase so the crowd never
    // marches in lockstep. The Walk clip walks in place; the root bone's
    // horizontal position is reset after each mixer update (see
    // updateRiggedPerson), so the clip can never drag the person away
    // from their path; the group's translation does the moving.
    let mixer = null, rootBone = null, rootRest = null, headBone = null, torsoBone = null;
    try {
      // Standing staff (a doctor at a desk, an engineer by the tunnel)
      // pass idle: true so they hold the Idle clip instead of marching
      // on the spot with the Walk clip. Everyone else walks, as before.
      const walkClip = (o.idle && THREE.AnimationClip.findByName(model.animations || [], 'Idle')) || THREE.AnimationClip.findByName(model.animations || [], 'Walk');
      if (walkClip) {
        mixer = new THREE.AnimationMixer(group);
        const action = mixer.clipAction(walkClip);
        action.play();
        action.time = Math.random() * (walkClip.duration || 1);
      }
      group.traverse(m => { if (!rootBone && m.isBone && (m.name === 'Bone' || m.name === 'Root')) rootBone = m; });
      if (!rootBone) group.traverse(m => { if (!rootBone && m.isBone) rootBone = m; });
      if (rootBone) rootRest = rootBone.position.clone();
      headBone = findBone(group, ['Head', 'Neck']);
      // The stoop leans on the torso: the Quaternius rigs have a
      // 'Torso' bone, the Ara rigs lean on 'Spine1' instead.
      torsoBone = findBone(group, ['Torso', 'Spine1']);
    } catch (e) { mixer = null; }
    // Face and fingers for the Quaternius rigs only: the same clear 3D
    // features as the main characters, so no crowd face is blank and
    // no hand is a mitten. The Ara rigs already have real faces, eyes,
    // hair and fingers, so adding primitives on top would put a second
    // set of eyes on a real face.
    if (!model.ara) {
      try {
        const layoutKey = CROWD_FACE_LAYOUT_BY_FILE[model.file];
        const layout = layoutKey ? CROWD_FACE_LAYOUTS[layoutKey] : null;
        const head = findBone(group, ['Head']);
        if (head && layout) addCrowdFaceFeatures(head, (model.headScale || 0.6) * s, layout, look.skin, model.fitScale || 1);
        addCrowdFingers(group, s, model.fitScale || 1, look.skin);
      } catch (e) { /* cosmetic; never break the crowd */ }
    }
    // A phone in the right hand for phone users: a small dark box on the
    // fist bone, with the head tilted down. A shopping bag hangs from the
    // left fist. These ride the skeleton, so they swing with the walk.
    if (o.phone) {
      const fist = findBone(group, ['FistR', 'HandR', 'RightHand']);
      if (fist) {
        const ph = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.16, 0.02), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.3, metalness: 0.5 }));
        ph.position.set(0, -0.05, 0.05); fist.add(ph);
      }
    }
    if (o.bags && o.bags >= 1) {
      const fist = findBone(group, ['FistL', 'HandL', 'LeftHand']);
      if (fist) {
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.28, 0.08), new THREE.MeshStandardMaterial({ color: 0xc0392b, roughness: 0.8 }));
        bag.position.set(0, -0.25, 0); fist.add(bag);
      }
    }
    // Walk speed from the age decade (20s brisk, 50s slow); phone users
    // walk slower. An explicit speed (for example kept through an
    // upgrade) is never overridden.
    let speed = o.speed;
    if (speed === undefined) {
      speed = traits.speedMin + Math.random() * (traits.speedMax - traits.speedMin);
    }
    if (o.phone) speed *= 0.75;
    // The rigs face opposite ways in model space: the Atlas rigs
    // (Matt, Lis, Sam) face -Z, the Casual rig (Jade) and the Ara rigs
    // face +Z. A walker must face the direction they move whichever
    // rig they are, so the per-frame rotation adds PI for the Atlas
    // rigs and nothing for Jade and Ara (see updatePedestrian in
    // action.js). Ara files have no face-layout entry, so they fall
    // through to faceYaw 0, which is their real facing.
    const faceLayoutKey = CROWD_FACE_LAYOUT_BY_FILE[model.file];
    const faceLayout = faceLayoutKey ? CROWD_FACE_LAYOUTS[faceLayoutKey] : null;
    const faceYaw = faceLayout && faceLayout.flipZ ? Math.PI : 0;
    const heading = o.heading !== undefined ? o.heading : Math.random() * Math.PI * 2;
    const bounds = o.bounds || { minX: -20, maxX: 20, minZ: -20, maxZ: 20 };
    const lane = o.lane || null;
    // A lane walker starts spread along the lane, not bunched at one
    // end: for a z lane the walker moves along z at x = fixed, for an
    // x lane along x at z = fixed. The old init always spread along x
    // and put z at fixed, so a z-lane crowd (the mission road drive,
    // the trek) teleported to the far end of its lane on the first
    // frame and the street the player drove through looked empty.
    // (Same fix as makePedestrian in action.js.)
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
    return {
      group, mixer, rootBone, rootRest, headBone, torsoBone, rigged: true, faceYaw, idle: !!o.idle,
      // The model this person was built from, kept on the person so
      // callers (the substation guards) can reach the matching Idle
      // clip and retry the look without reverse-matching clips.
      // kind rides with it ('ara', 'quat', or a uniform role) so
      // upgrades and rebuilds keep a role person on their rig and a
      // street person on theirs.
      model, kind: model.role || (model.ara ? 'ara' : 'quat'),
      phone: !!o.phone, pockets: !!o.pockets, bags: o.bags || 0, age, stoop: traits.stoop,
      heading, bounds, lane, look, body,
      x: startX,
      z: startZ,
      speed, phase: Math.random() * 6.28,
      leader: o.leader || null, latOffset: o.latOffset || 0,
      legL: null, legR: null, armL: null, armR: null, headGroup: null, bagMeshes: []
    };
  } catch (e) { return null; }
}
// Advance a rigged person's walk clip and keep the root bone in place.
// Call this from updatePedestrian for rigged people.
const _stoopQ = new THREE.Quaternion();
const _stoopX = new THREE.Vector3(1, 0, 0);
export function updateRiggedPerson(p, dt) {
  if (!p || !p.mixer) return;
  try {
    p.mixer.update(dt);
    if (p.rootBone && p.rootRest) {
      p.rootBone.position.x = p.rootRest.x;
      p.rootBone.position.z = p.rootRest.z;
    }
    // Older people stoop slightly: add a small forward lean on the torso
    // after the mixer update, so the walk sway is kept and the stoop
    // rides on top of it. The mixer resets the torso each frame, so
    // this never accumulates.
    if (p.stoop && p.torsoBone) {
      // The stoop rides on the clip pose, which the mixer rewrites
      // every frame while an action has weight. If no action is
      // writing the torso (a crossfade that ended at weight zero, a
      // stopped idle), multiplying again each frame folds the
      // person double within a second: a substation guard was seen
      // bent over his desk with his head hanging down (user
      // 2026-12-13). Capture the upright torso once, heal any fold
      // back to it, and only then add the small stoop.
      if (!p.torsoRest) p.torsoRest = p.torsoBone.quaternion.clone();
      if (p.torsoBone.quaternion.angleTo(p.torsoRest) > 0.6) {
        p.torsoBone.quaternion.copy(p.torsoRest);
      }
      _stoopQ.setFromAxisAngle(_stoopX, p.stoop);
      p.torsoBone.quaternion.multiply(_stoopQ);
    }
    // Phone users look down at the phone: re-apply the head tilt after
    // the mixer update, or the clip overwrites it.
    if (p.phone && p.headBone) p.headBone.rotation.x = 0.45;
  } catch (e) { /* a failed mixer update must never stop the crowd */ }
}
// ---------- Seated people (symposium audience) ----------
// The seated pose, measured from the rigged model files in Node: the
// thighs swing forward (about each leg bone's local X axis, applied on
// top of the bone's rest rotation) and the shins drop, the forearms
// rest on the lap, the torso leans slightly forward, and then the
// group is lowered so the hips sit at seat height. Jade's SitDown clip
// was measured too, but it is a deep squat-sit (knees 0.21 m below the
// hips, feet 0.07 m under the floor for a 0.45 m chair), so the manual
// pose is used for all four models. Verified numbers, production scale,
// per model: hips 0.42-0.47, knees 0.35-0.47, lowest mesh point (the
// shoe sole) -0.02 to 0.11 m, soles 0.29-0.52 m forward of the hips.
// The pose is measured after scaling, so the numbers hold at any scale.
function applySeatedPose(group, model) {
  const sit = (model && model.sit) || { thighL: 110, thighR: 110, shinL: -110, shinR: -110, shoulder: -25, elbow: -55, hipsY: 0.42 };
  const rest = new Map();
  const delta = (bone, deg) => {
    if (!bone) return;
    if (!rest.has(bone)) rest.set(bone, bone.quaternion.clone());
    const dq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), THREE.MathUtils.degToRad(deg));
    bone.quaternion.copy(rest.get(bone)).multiply(dq);
  };
  const bones = {
    hips: findBone(group, ['Hips']),
    torso: findBone(group, ['Torso']),
    head: findBone(group, ['Head']),
    upperLegL: findBone(group, ['UpperLegL']),
    upperLegR: findBone(group, ['UpperLegR']),
    lowerLegL: findBone(group, ['LowerLegL']),
    lowerLegR: findBone(group, ['LowerLegR'])
  };
  if (!bones.hips || !bones.upperLegL || !bones.lowerLegL) return null;
  delta(bones.upperLegL, sit.thighL);
  delta(bones.upperLegR, sit.thighR);
  delta(bones.lowerLegL, sit.shinL);
  delta(bones.lowerLegR, sit.shinR);
  // Forearms rest on the lap: upper arms swing slightly forward, elbows bend.
  // (The Matt rigs' shoulder local X maps to world -X, so their angle is
  // negative; Jade's maps the other way, so hers is positive. The elbow
  // sign is the same for all four rigs.)
  delta(findBone(group, ['ShoulderL']), sit.shoulder);
  delta(findBone(group, ['ShoulderR']), sit.shoulder);
  delta(findBone(group, ['LowerArmL']), sit.elbow);
  delta(findBone(group, ['LowerArmR']), sit.elbow);
  // A slight forward lean, so the sitter reads as listening, not slouching.
  delta(bones.torso, -7);
  // Lower the group so the hips sit at seat height, whatever the model
  // scale is: measure the posed hips in world space and shift by the gap.
  group.updateMatrixWorld(true);
  const hp = new THREE.Vector3();
  bones.hips.getWorldPosition(hp);
  group.position.y += sit.hipsY - hp.y;
  group.updateMatrixWorld(true);
  // The sway animation works from the posed rotations, not the rest pose.
  const baseQuats = new Map();
  if (bones.torso) baseQuats.set('torso', bones.torso.quaternion.clone());
  if (bones.head) baseQuats.set('head', bones.head.quaternion.clone());
  return { bones, baseQuats };
}
// Build one seated audience member from a rigged model. Returns null
// when no crowd model is loaded yet. opts: { modelIndex, x, z, heading,
// scale }. The person never walks; updateSeatedPerson gives them a
// subtle idle sway. The hips end up at seat height over (x, z) - the
// caller centres the hips over the chair, since each model's hips sit
// at a different offset from its group origin.
export function makeSeatedPerson(opts) {
  const o = opts || {};
  // Sitters always use the Quaternius rigs: the seated pose is
  // measured on those rigs (UpperLegL/LowerLegL bones), and the Ara
  // rigs use different bone names, so an Ara sitter would fail the
  // pose and return null.
  const model = pickModel(o.modelIndex, undefined, 'quat');
  if (!model) return null;
  try {
    const group = cloneSkinned(model.scene);
    group.userData.keepAlive = true;
    // Ethnicity + body type, as for walkers: each sitter gets their own
    // skin tone, hair and clothes, and a clearly different height and
    // build. Age too: a sitter in their 40s or 50s may have grey hair
    // and sit slightly shorter. The seated pose is measured after
    // scaling (see applySeatedPose), so the hips still land at seat
    // height and the feet stay near the floor at every size; a short
    // sitter's feet may dangle a little, as a short person's do.
    const age = o.age || pickAge();
    const traits = ageTraits(age);
    const look = o.look || pickLook();
    if (!o.look && Math.random() < traits.grey) look.hair = 0x8a8a8a;
    const body = o.body || pickBodyType();
    applyLook(group, model, look);
    const s = (o.scale !== undefined ? o.scale : 1) * (1.68 / model.height) * body.height * traits.height;
    const sj = 0.98 + Math.random() * 0.04;
    group.scale.set(s * body.width, s * sj, s * body.width);
    group.traverse(m => { m.castShadow = true; });
    // Same culling guard as makeRiggedPerson: a seated figure must
    // never be culled by a stale skinned bounding sphere.
    group.traverse(m => { if (m.isMesh) m.frustumCulled = false; });
    group.position.set(o.x || 0, 0, o.z || 0);
    // The rigs face opposite ways in model space (Atlas -Z, Casual
    // +Z), so add the rig's own faceYaw to the requested heading, or
    // half the audience sits facing the back of the hall.
    const layoutKey = CROWD_FACE_LAYOUT_BY_FILE[model.file];
    const layout = layoutKey ? CROWD_FACE_LAYOUTS[layoutKey] : null;
    const faceYaw = layout && layout.flipZ ? Math.PI : 0;
    group.rotation.y = (o.heading || 0) + faceYaw;
    const posed = applySeatedPose(group, model);
    if (!posed) return null;
    // Face and fingers for everyone, as for walkers.
    try {
      if (posed.bones.head && layout) addCrowdFaceFeatures(posed.bones.head, (model.headScale || 0.6) * s, layout, look.skin, model.fitScale || 1);
      addCrowdFingers(group, s, model.fitScale || 1, look.skin);
    } catch (e) { /* cosmetic; never break the crowd */ }
    return {
      group, seated: true, rigged: true, mixer: null,
      phase: Math.random() * 6.28, bones: posed.bones, baseQuats: posed.baseQuats,
      look, body, age
    };
  } catch (e) { return null; }
}
// A seated person's idle: a slow torso sway and an occasional head
// turn, applied on top of the posed rotations. Call once per frame
// from the room's animate loop. t is seconds.
const _seatQ = new THREE.Quaternion();
const _seatX = new THREE.Vector3(1, 0, 0);
const _seatY = new THREE.Vector3(0, 1, 0);
export function updateSeatedPerson(p, t) {
  if (!p || !p.bones || !p.baseQuats) return;
  try {
    if (p.bones.torso && p.baseQuats.get('torso')) {
      _seatQ.setFromAxisAngle(_seatX, Math.sin(t * 0.5 + p.phase) * 0.02);
      p.bones.torso.quaternion.copy(p.baseQuats.get('torso')).multiply(_seatQ);
    }
    if (p.bones.head && p.baseQuats.get('head')) {
      _seatQ.setFromAxisAngle(_seatY, Math.sin(t * 0.23 + p.phase * 1.7) * 0.12);
      p.bones.head.quaternion.copy(p.baseQuats.get('head')).multiply(_seatQ);
    }
  } catch (e) { /* a failed sway must never stop the crowd */ }
}
// Swap a primitive pedestrian for a rigged clone, keeping its position,
// heading, speed and walk phase, so the crowd upgrades in place when the
// models finish loading. Returns true when it upgraded. If the person
// is not in a scene yet (no parent), the rigged group is still built and
// p.group is swapped to it, so the caller adds the rigged person when it
// places them; the upgrade is never skipped just because the group had
// no parent at that moment.
export function upgradePedestrian(p) {
  if (!p || p.rigged || !crowdReady()) return false;
  const old = p.group;
  if (!old) return false;
  const parent = old.parent;
  const rigged = makeRiggedPerson({
    x: p.x, z: p.z, heading: p.heading, speed: p.speed,
    bounds: p.bounds, lane: p.lane, leader: p.leader, latOffset: p.latOffset,
    phone: p.phone, pockets: p.pockets, bags: p.bags, age: p.age,
    look: p.look, body: p.body, idle: p.idle,
    // Keep a role person on their rig: a police officer upgrades to
    // the Ara police model, a sailor to the Ara sailor, other
    // uniformed staff (doctor, vendor) to the Quaternius rig whose
    // palette carries their colour. A street person takes the street
    // default (Ara first).
    kind: p.uniform === 'police' ? 'police' : (p.uniform === 'navy' ? 'sailor' : (p.uniform ? 'quat' : undefined))
  });
  if (!rigged) return false;
  // Same culling guard as addStaff: an upgraded figure must not be
  // frustum-culled by a stale skinned-mesh bounding sphere (the
  // symposium Host was present in the scene graph but not drawn on
  // the live check).
  try { rigged.group.traverse(m => { if (m.isMesh) m.frustumCulled = false; }); } catch (e) { /* ignore */ }
  try {
    if (parent) parent.remove(old);
    try {
      old.traverse(m => {
        try { if (m.geometry) m.geometry.dispose(); } catch (e) { /* ignore */ }
        try {
          const mats = Array.isArray(m.material) ? m.material : (m.material ? [m.material] : []);
          for (const mm of mats) { try { mm.dispose(); } catch (e) { /* ignore */ } }
        } catch (e) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
    rigged.group.position.copy(old.position);
    rigged.group.rotation.copy(old.rotation);
    // Do NOT copy the old scale: the primitive's scale is uniform, but
    // the rigged clone was built from this person's body type (fat/thin
    // width on X/Z, tall/short height on Y). Copying the old scale
    // would flatten every upgraded person back to medium width.
    rigged.phase = p.phase;
    if (parent) parent.add(rigged.group);
    p.group = rigged.group;
    p.mixer = rigged.mixer; p.rootBone = rigged.rootBone; p.rootRest = rigged.rootRest;
    p.headBone = rigged.headBone; p.torsoBone = rigged.torsoBone; p.stoop = rigged.stoop; p.rigged = true;
    // The rig's own facing offset must ride across the upgrade too:
    // without it updatePedestrian defaults to PI, which turns a
    // Casual-rig person (faceYaw 0, faces +Z) backwards.
    p.faceYaw = rigged.faceYaw; p.idle = rigged.idle;
    // The model and kind ride across too, so callers can tell an Ara
    // uniformed person (uniform baked in, no primitive kit to add)
    // from a Quaternius role person after the upgrade.
    p.model = rigged.model; p.kind = rigged.kind;
    p.legL = null; p.legR = null; p.armL = null; p.armR = null; p.headGroup = null; p.bagMeshes = [];
    return true;
  } catch (e) { return false; }
}
export function queueUpgrade(p) {
  if (!p || p.rigged) return;
  if (pendingUpgrades.indexOf(p) === -1) pendingUpgrades.push(p);
}
function flushUpgrades() {
  for (let i = pendingUpgrades.length - 1; i >= 0; i--) {
    const p = pendingUpgrades[i];
    if (!p || p.rigged) { pendingUpgrades.splice(i, 1); continue; }
    if (upgradePedestrian(p)) pendingUpgrades.splice(i, 1);
  }
}
// action.js imports this name; it is the same flush as above.
export { flushUpgrades as processUpgradeQueue };

