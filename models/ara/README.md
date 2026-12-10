# Realistic street crowd - Ara 3D Gen

Six realistic humans for the street crowd in THE LAST SIGNAL, generated
with Ara 3D Gen (ara3d 0.28.0, MIT licence, MakeHuman-based, no account
or payment needed). Main characters (Jade, Caleb, Nurse, Walter, the
player) and role people (staff, officers, guards, vendors) and sitters
keep the Quaternius rigs; see crowd.js for which set each person uses.

## The six people

- crowd-m1.glb: man, 28, African, short hair, street tee and jeans, sneakers
- crowd-m2.glb: man, 45, African, buzz cut, stubble, casual suit, loafers
- crowd-m3.glb: man, 35, Saxon, short hair, casual suit, oxfords
- crowd-f1.glb: woman, 26, African, box braids, casual suit, sneakers
- crowd-f2.glb: woman, 40, African, bob, tiered dress, heels
- crowd-f3.glb: woman, 32, Saxon, ponytail, casual suit, sneakers

All face +Z with feet at y=0. Clips: Walk, Idle, Talk with gestures,
Phone call, Texting, Sit idle (chair). Heights 1.63 to 2.00 m, measured
from the files at load time by crowd.js.

## Size (after slimming)

- m1 1.03 MB, 13,376 tris; m2 0.79 MB, 10,455 tris; m3 0.84 MB, 10,568 tris
- f1 1.30 MB, 27,306 tris (braids); f2 1.04 MB, 15,333 tris; f3 0.99 MB, 13,254 tris
- Total about 6.0 MB for the set. Raw exports were 4.8 to 7.9 MB each.

## How they were made (so a re-export stays correct)

1. Export low detail with the six clips:
   npx ara3d export --params params/<id>.json --formats glb --detail low
   --animations walk,idle,talk_gestures,phone_call,texting,sit_idle
2. Simplify the mesh first, on the original file:
   npx gltfpack -i raw.glb -o gp.glb -si 0.2 -noq
3. Strip morph targets, the weights animation channels that drive them,
   and normal maps (gltf-transform script), then shrink textures:
   npx @gltf-transform/cli resize final.glb slim.glb --width 256 --height 256

Order matters: stripping the morphs first makes gltfpack reject the
file, because the clips carry a weights channel. Do not use gltfpack
-tc (KTX2 textures need a loader the game does not have) or -c
(meshopt compression). The -noq flag keeps the output unquantised for
maximum loader compatibility.

Author: Moshood Sodiq Olasunkanmi.
