# Build 19 · Kestrel Reef and the depot

## Fly a meadow into existence

[Take off with Kestrel Reef](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&reef=1). This playtest link starts close to the aircraft. In the regular game look for the ivory and teal wing icon. Choose **Bloom** and drag on bare sand, soil, silt, peat or clay. Try both banks of a channel. Use **Move** for a flight without planting. The gravel depot is deliberately left clear.

The idea is to make returning to a worked site rewarding. A planting pass turns bare ground into a meadow that can be cut again. Four battery-powered fan units counter-rotate in pairs and tilt for travel. Two articulated wings unfold above the launch bay. The orange pods swing out while seeding. The trailing boom carries a survey sensor in the design. [Joby’s tilting electric propulsion](https://www.jobyaviation.com/technology) and [AirSeed’s planting drones](https://www.airseedtech.com/our-technology) informed this fictional machine.

Kestrel follows the terrain on the fleet’s route planner. It shares obstacle and slope constraints with ground vehicles. It does not simulate free flight, downwash, battery drain or seed supply. Growth is accelerated. The most recent 420 flowers are decorative. Living turf stays in the terrain until disturbed. Rocks, gravel, paved surfaces, snow, mud, existing grass and standing water are excluded.

## Leave the depot

The central crane is fixed. Other machines face out of a ring of painted bays, assigned in random order. White chevrons point to separate exits. The markings yield to digging and flooding. On difficult ground the depot can expand. The layout check covers 128 Sandbox patch arrangements. In a simultaneous departure trial on seed 123, all 19 mobile machines in Sandbox and all 23 in Nature Preserve moved clear. Vehicles can still meet once they turn onto shared tracks.

## Try the earlier paving craft

1. Open [the optional Strata Forge fleet](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&forge=1). A fixed seed repeats the layout.
2. Pick the ringed amber core in the vehicle tray. Selecting an icon leaves the view in place. Use the camera control for a closer look. An order or direct selection in the world can still engage follow.
3. Pick **Pave** and drag a strip on dry road base. Watch the core, four pulsing lift rings and descending paving head. The craft grades loose aggregate, lays a bond coat and hot mix, then compacts the strip. A second pass can press existing asphalt without adding height. Try crossing a puddle. Wet ground leaves a gap. Reduced motion stills the rings and suppresses the wave. Lower graphics settings can show a translucent wave without refraction.
4. For the original finite chip hopper, open [the alternate fleet](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&chips=1). All three variants share one tray slot.

## Where the material changes

| Stage | What to look for | Remaining approximation |
| --- | --- | --- |
| Ground to bucket | The same dry, damp and soaked palette follows each load. The shared gravel, soil and rock maps use the terrain scale. Dry surfaces have very little sheen. | Lighting inside the bucket differs from open ground. Texture coordinates travel with the container. Cuts, strata, tracks and compaction marks belong to the original surface. Torn turf becomes soil. |
| Bucket to bed | Incoming scoops affect the part of the pile they hit. A large deposit spreads into nearby columns. Colour, wetness and texture move as the pile slides. | The heap is a height grid. It blends adjacent grains and cannot show an overhang. A mixed discharge can still use the dominant material. |
| Falling and tipping | The cut throws less loose material. Wet cuts suppress dust. The optional dense material-point surface uses the cargo shader. | Individual airborne grains are simplified shaded shapes. Fine sediment and distant piles are cheaper to draw. A moving stream will not show every stone seen in a bed. |
| Paving | Liquid emulsion, hot mix and concrete stay distinct. Strata skips exposed emulsion, concrete, snow, mud, rock and standing water. | The Forge is fictional. It replenishes its own supply, bonds its buried film instantly and has no fuel, heat or aggregate delivery budget. It cannot replace a full terrain grader. |
| Water and curing | Local flow carries suspended material. Moisture changes the colour, grip and surface response. | Time is accelerated. Deep layers, runoff away from active sites and curing are approximations. There is no chemical or thermal solver. |

See [all 20 materials](MATERIALS.md), the [development plan](LANDSCAPES.md) and the [earlier research](REALISM.md).

## Fleet and sound

The foreman estimates fill time over a scoop cycle, stages the next truck, checks for departing traffic, reserves separate available tips and sends empty trucks back to the line. A controlled flat-site run used two preloaded trucks and two destinations. Both emptied and returned. Congested, steep and changing sites still need playtesting. The new wheeled road machines steer at their hubs with a separate wheel spin axis.

Six banks contain four generated takes each for hydraulic release, cutting, loading, mud, water entry and river sound. The game decodes them locally. A fresh source starts for each accent with variation in pitch, level and spacing. Immediate repeats are excluded per bank. Up to five accents can sound together. Sustained engine layers still use loops with varying pitch and gain. Mute, volume and distance controls apply. The Forge uses an electric lift tone.

## References and verification

- [Truck dispatch research](https://www.mdpi.com/2673-6489/3/4/43) informed the loading, travel, tipping and return stages. The waiting times are gameplay choices.
- [FHWA on warm mix asphalt](https://www.fhwa.dot.gov/INNOVATION/everydaycounts/edc-1/wma-faqs.cfm) informed the distinction between placement and compaction. The hovering machine and instant bonding are inventions.
- [Three.js material response](https://threejs.org/docs/pages/MeshStandardMaterial.html) guided the first roughness comparison. Matching the terrain lighting and actual stone textures gave a closer match in the final gravel comparison.
- [ElevenLabs sound effects](https://elevenlabs.io/docs/overview/capabilities/sound-effects), [Web Audio sample playback](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode) and [parameter smoothing](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime) informed the one-shot banks and gain envelopes.

Run `npm test`, `npm run build` and `node tools/bench-kernel.mjs`. For a visual comparison, fill a truck with gravel on loose gravel at the same moisture. Look for individual stones across both surfaces. Tip it, then repeat with wet clay. Check that selection keeps the camera steady and that driving away fades the work sounds.

Local browser checks cover the desktop and two emulated touch layouts. Actual tablet frame rates and speaker sound remain unverified. Large pans can still hitch. The production bundle still triggers a size warning.
