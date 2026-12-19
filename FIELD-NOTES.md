# Build 19 · Bramble and the expanded Preserve

## Build 19.8 playtest

Select Tide, Canyon or either long end dump. Stop with the ramp folded or bed lowered. **Back in** lets you tap the ground where the tail should stop, within 32 m of the current tail. Tap **Cancel** before choosing a spot to return to normal. Backing alone keeps the load aboard. Regular **Move** still aims the cab. For a first run, try a point six metres behind the tail and one metre to the side. Leave room in front for the tractor to pull up.

## Build 19.7 playtest

Each level offers **Learn with Bill?** after loading. The green check begins an eight-word practice session. X chooses free play or ends a lesson at any time. The speaker repeats the prompt. Use it if your browser needs a tap to start sound. The words are BUCKET, SAND, SHOVEL, DIG, WATER, POUR, TRUCK and MOVE. Follow the animated work glove on the actual tool tray and in the yard. The hill and water you make stay in the level. Completed actions wait for the spoken spelling to finish. The ten Bill voice clips were generated in ElevenLabs with the creator's saved voice and play locally.

The Sandbox opens on a flat work yard. The Preserve adds the highlands, springs and biome controls. Both show the mode, build and seed on the welcome card.

Pick **Springs** and choose a headwater or a bench. Water starts dry. Each source begins at up to four times its sustained feed. It tapers over 13.5 simulation seconds when the current links eight downstream cells or the priming clock hits 14 seconds. A blocked head caps at 2.6 m. Sources do not restart on camera moves. A poured puddle joining a stream transfers its volume to the regional solver. Wheels can take water back out and displace it. Small cuts can change local depth without changing the whole 4 m regional route.

The blue tandem and green tridem end dumps each have their own dimensions, rear targets, turn limits and capacities. The red and yellow trucks keep their rigid beds. The eight-axle mobile crane has four carrier-mounted amber warning lights.

### Sound check

Compare the same route empty and full. Listen during takeoff, a sustained climb, coasting, and a second pull. Engine speed controls pitch. Strain blends the exhaust under load. The pickup, compact diesels, industrial diesels, heavy V8s and highway diesels share five loaded recordings with individual filtering and response times. These are artistic engine assignments for fictional machines. The tower crane stays electric. Bramble places feet in pairs of tripod groups.

All twenty ground profiles have their own rolling and cutting settings. Some share the same source audio. The dominant material removed by a cut, bite size and moisture control its sound. Water changes the tyre sound with immersion. Stream speed, water depth and height lost over 1.5 m control the change from brook to cascade.

Twelve new original sound effects generated with ElevenLabs in December 2026 are stored in sounds/ as f-torque, f-lug, f-v8, f-plant, f-compact, f-gas, f-tread, f-pave, f-loam, f-sod, f-stone and f-falls MP3 files. They are trimmed, filtered, loudness matched and cached locally. Short overlapping excerpts change offset and length independently. No external audio API is used during play. Earlier synthesized engine pulses and noise continue underneath. No recording is a certified match for a particular manufacturer's engine.

## Start at the depot

[Open the depot](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&depot=1). The house button returns to the central yard. Tap twice to call the fleet home. Picking a tray or map icon leaves the camera in place. Move orders also leave the camera in place. The explicit camera and location controls still work.

In the Preserve, approach the numbered aggregate bins from the open side. The bins hold sand, soil, gravel and rock in that order. Dig into the toes of the heaps, or tip another load against the back. The dividers and floor are part of the height field. Overfilling can spill material over the edge. The wall model uses a fixed concrete face and rock support underneath. It does not model structural failure. [Open-front aggregate bays](https://tuffshel.co.uk/tuffshel-blok/) informed the layout.

## Plant a meadow

[Meet Bramble](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&bramble=1). Look for the sprout under glass. Choose **Bloom** and drag over bare sand, soil, silt, peat or clay. Use **Move** to travel without planting. A planting pass turns bare ground into a meadow that can be cut again. Bramble replaces Kestrel Reef in both worlds.

The walking nursery has six articulated legs, alternating sets of three feet and two folding seed dispensers. Its body follows the ground vehicle planner. Feet use animated joint positions without individual traction simulation. Growth is accelerated. The most recent 420 flower clusters are decorative. Living turf stays in the terrain until disturbed. Rocks, gravel, paved surfaces, snow, mud, existing grass and standing water are excluded.

## Explore and test

The Preserve measures 1,920 by 1,760 world units. The central 192 by 176 basin retains its fine river, wildlife and roads. Outlying hills, woods and lakes are generated at four-unit spacing. The local solver and active work sites run at 0.125-unit spacing. The distant terrain is an approximation. Machines use a conservative square travel limit within the rectangular map. Details of old inactive sites can be simplified when the cache fills.

The [GPU Gems chapter on geometry clipmaps](https://developer.nvidia.com/gpugems/gpugems2/part-i-geometric-complexity/chapter-2-terrain-rendering-using-gpu-based-geometry) describes blending between resolutions. Here, the incoming mesh samples the outgoing triangle's water level, signed depth and current. The shader transitions over 0.48 seconds. The distant river uses a channel direction estimate. Work in distant patches continues independently. Fast sweeps avoid simulating every crossed strip.

On seed 123, the 1280 by 800 desktop browser checked 3,220 detailed tile states across distant camera changes with no simultaneous coarse and fine surfaces. A separate ten-second test added 150 small water pours every twelve frames while following the river. Limiting catch-up and terrain writes reduced the measured 95th percentile from 96.9 ms to 47.8 ms. The second run processed 5,400 pours and still had a 96.4 ms worst frame. A normal fast sweep had four frames above 33 ms, the longest 137 ms. These are individual desktop trials. Heavy load can slow game time.

Earlier research on [electric propulsion](https://www.jobyaviation.com/technology) and [drone planting](https://www.airseedtech.com/our-technology) informed the retired aircraft prototype in commit 365748d.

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
