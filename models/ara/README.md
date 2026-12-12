# Realistic people - Ara 3D Gen

Realistic humans for THE LAST SIGNAL, generated with Ara 3D Gen
(ara3d 0.28.0, MIT licence, MakeHuman-based, no account or payment
needed). The main characters (the player, Jade, Caleb, Nurse) use Ara
models; uniformed role people (police, security guards, sailors) use
Ara models generated already wearing the uniform; staff, vendors and
sitters keep the Quaternius rigs, and Walter stays the static Sam
scan; see crowd.js and game.js for which set each person uses.

## The six street crowd people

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

## The four main characters

- player.glb: man, 28, Asian, short hair, navy shirt, dark trousers,
  white sneakers. The player: navy is the spec, baked in. Rebuilt
  2026-12-11 as an Asian man per the user's decision (was African);
  outfit, age and height unchanged.
- jade.glb: woman, 26, Saxon, brown ponytail, slate tee, dark jeans,
  white sneakers. Her slate look, kept from the old model.
- caleb.glb: man, 30, Saxon, short hair, orange tee, green jeans, white
  sneakers. His orange and green, kept from the old model. The game
  adds his navy NYPD cap and gold badge in code (game.js).
- nurse.glb: woman, 30, African, teal scrubs, stethoscope, white
  sneakers. Built from the "The Nurse" preset with African features.

All face +Z with feet at y=0. Clips: Walk, Idle, Talk with gestures,
Phone call, Texting, Sit idle (chair). The player is normalised to
1.68 m by player.js; Jade, Caleb and Nurse to 1.68 m by game.js.
The player keeps his own sneakers (the model's Sneaker meshes, hidden
while lying); the train cast patrols the car on the Walk clip.

## Size (after slimming)

- player 1.49 MB (high detail, -si 0.2, 256 px textures); jade 2.49 MB, caleb 2.32 MB,
  nurse 2.37 MB (medium detail). Total about 8.7 MB for the four.
  Raw exports were 7.8 to 14.1 MB each.

## The uniformed role people

Generated 2026-12-12, already wearing the uniform, so the exact
colours are baked in and never recoloured. Params in params/.

- police-m1.glb: man, 32, African, "Police Officer (USA)" preset,
  navy uniform shirt and trousers, cap, gold badge, nameplate and
  epaulettes. 0.98 MB, 12,124 tris, 1.80 m with cap.
- police-f1.glb: woman, 30, Saxon, same navy police uniform, hair
  bun under the cap. 1.04 MB, 12,384 tris, 1.67 m with cap.
- security-m1.glb: man, 35, African, "Security Guard" preset,
  near-black uniform, cap, silver badge, earpiece, boots. No
  SECURITY lettering, so act2.js still adds the chest patch.
  0.99 MB, 11,604 tris, 1.79 m with cap.
- sailor-m1.glb: man, 28, Saxon, white dress uniform, navy neck
  scarf, white cap. 1.01 MB, 12,457 tris, 1.73 m with cap.

The cap is Ara's baseball cap (no peaked cap exists in Ara), worn
brim-forward. Adding any garmentStyles entry to a preset recolours
the whole uniform, so the params deliberately have none; the preset
colours survive only without it. All face +Z with feet at y=0, same
six clips, same slimming pipeline as the crowd set. crowd.js keeps
them in their own pool by role tag, so a civilian never spawns in
uniform and an officer never spawns as a civilian.

## How they were made (so a re-export stays correct)

1. Export with the six clips:
   npx ara3d export --params params/<id>.json --formats glb
   --animations walk,idle,talk_gestures,phone_call,texting,sit_idle
   --detail low (crowd) / medium (Jade, Caleb, Nurse) / high (player)
2. Simplify the mesh first, on the original file:
   npx gltfpack -i raw.glb -o gp.glb -si 0.2 -noq (crowd)
   -si 0.4 -noq (Jade, Caleb, Nurse) / -si 0.5 -noq (player, first
   export). The player re-export of 2026-12-11 used -si 0.2 -noq.
3. Strip morph targets, the weights animation channels that drive them,
   and normal maps (gltf-transform script, with prune() so the orphaned
   morph accessors are dropped), then shrink textures:
   npx @gltf-transform/cli resize final.glb slim.glb --width 256 --height 256 (crowd)
   --width 512 --height 512 (main characters; the 2026-12-11 player
   re-export used 256)

Order matters: stripping the morphs first makes gltfpack reject the
file, because the clips carry a weights channel. Do not use gltfpack
-tc (KTX2 textures need a loader the game does not have) or -c
(meshopt compression). The -noq flag keeps the output unquantised for
maximum loader compatibility. Without prune() the stripped file stays
huge: gltfpack densifies the sparse morph targets (34 per primitive,
about 19 MB on the player), and only prune() drops them.

Outfit colours: a top + bottom pair collapses into a single "Outfit"
(casual suit) texture and the garment colours are ignored. To keep
separate garments with their own colours, use an outfit set instead:
outfit "set_street_tee_jeans" keeps "Oversized tee" and "Baggy jeans"
as separate materials, and garmentStyles colours apply to each. The
player keeps the collapsed casual suit because its default navy shirt
and dark trousers already match his spec. The Nurse preset keeps its
own scrubs and stethoscope; only ethnicity, age and skin are overridden.

Author: Moshood Sodiq Olasunkanmi.
