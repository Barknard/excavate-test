# Heavy transport · Build 19

## Design and scope
Use the existing profileOf(m) measurements and driver, terrain, traffic, foreman and convoy systems. Add a fleet-wide dispatcher for exclusive equipment and access reservations. A ramp is a shared work lane. Only one vehicle at a time can use it. Keep both semis independent so they can load together. Each should work in both maps and retain the same machine objects, controls and attachments after unloading.

1. Park on two long tangents outside the radial bays, with straight exits and room behind.
2. Mount a low three-position equipment deck on a fifth wheel. Fit a sliding hydraulic tail, warning bar, lights, turning wheels and articulated axle group. Differentiate a short flat cab and a long bonnet in shape, sound, steer limits and acceleration.
3. Use a single manifest to request idle equipment. Reserve before dispatch. Stage front to rear, retract before motion, reverse out in the opposite order, and release each machine to the ordinary job planner. Keep the driver in control of the destination.
4. Test clearance, slopes, partial loads, occupied ramps, hand control, off-camera work, turns, complete trips, offline caching and re-use of workers.

## Reference
[FHWA truck handling, chapter VII](https://www.fhwa.dot.gov/reports/tswstudy/Vol3-Chapter7.pdf#page=2) describes low-speed offtracking. A long distance from the kingpin to the trailer axle group draws the inside path inwards. Keep the old axle centre, move the hitch, then project the axle back onto the drawbar circle. Use the new direction for deck contact, passengers and wheel rotation. Limit articulation and reverse speed to make tight turns controllable.

[Trail King's hydraulic tail](https://www.trailking.com/products/tkht-hydraulic-tail/) gives a 12.5 degree load angle. [Landoll's equipment trailers](https://landoll.com/landoll-trailers/traveling-axle/) illustrate why a shallow approach matters. Our custom equipment trailer uses a sliding tail and fixed bogie. Dimensions and capacity are tuned for the game's machines. This is a game, not a transport rating or operating guide.

## Environmental review
[Soil science and existing model](SOIL-SCIENCE.md) · [FHWA drainage and hydraulic conductivity](https://www.fhwa.dot.gov/engineering/geotech/pubs/05037/05d.cfm) · [HEC-RAS sediment guidance](https://www.hec.usace.army.mil/software/hec-ras/documentation/HEC-RAS_6.0_1D_Sediment_User_Manual.pdf#page=241).

The audit covers all 20 surface recipes, ordered cover and cut pairs, submerged deposits, grain motion, settlement, infiltration, compaction, drying, wheel contact and rendering. Treat the coefficients as relative game responses. The hydraulic conductivity ordering motivates drainage. It is not a conversion from laboratory permeability. Settling and incipient movement have separate controls.

- Sand has a damp strength peak. Coarse sand has faster drainage and lower mobility. Silt softens on saturation and remains suspended longer. Soil retains moisture. Peat yields deeper and carries slowly settling organic fines. Mud shears easily. Both clays resist infiltration and lose traction at high water content.
- Gravel drains freely. Rounded cobbles roll farther and resist pickup by current. Angular crushed stone interlocks. Road base with fines packs readily and drains slower. Rubble is loose broken material. Native grey and red rock keep their bedrock limits.
- Snow has its own packing, melt and ice response. A frozen surface clears previous tyre sink. Rooted turf tears to soil. Hot mix gains grip under rolling, emulsion bonds as a skin and fresh concrete yields until it cures.
- Preserve driving previously interpolated stale inherited dry and wet endpoints. It now queries the same ground response including packing, ice and cure. Active distant jobs use their local fine surface. Flying grains query distant water. A fresh concrete overlay starts a new surface cure clock.
- Ground stones use stable world samples distributed across the view. Flight keeps graded fragments during zoom. Pointer strokes subdivide long events without changing total delivered volume.
- Limits include a height field, two suspended sediment groups with representative colours, coarse dormant cells and a single exposed cure clock per column. The simulations do not resolve individual pores, chemical reactions or every physical grain.

## Operating the stockyard

Both Sandbox and Nature Preserve have the same 16 numbered, open-front bays. Use **Bins** to find one and set the bucket recipe. The shovel takes a physical load when you tap a stockpile. Tap the destination with the shovel to drop it. Outside the bins the empty shovel retains its trench and removal controls.

| Bays | Stock |
| --- | --- |
| 01-04 | Sand, soil, gravel, rock |
| 05-07 | Peat, silt, grey clay |
| 08-10 | Clay, mud, coarse sand |
| 11-13 | Road base, crushed stone, asphalt |
| 14-16 | Cobbles, red rock, rubble |

Snow, turf, concrete and asphalt emulsion have separate tools in the finder. Loose stock and wall geometry share one layout. A truck tips at the opening. A crew checks surface identity before picking a source. Local restocking depends on actual nearby supplies. Rock extraction requires suitable equipment. Surface treatments, manufactured mixes and rock do not automatically regenerate.

Sandbox deposits include peat over silt and coarse sand over cobbles. Quick builds add graded road base, quarry rubble under crushed stone and pond sediment over grey clay. The mixer has six additional batches. Only concrete gets the automatic screed and curing treatment. A real concrete pump has narrower limits than this play tool.

## Moving machines

Choose Tide (cabover) or Canyon (longnose) and press **Locate** to centre the view. Press **Load +** and select up to three available, empty machines. Each approaches the tail under its own drive profile. When the ramp retracts, issue a drive order on open terrain. Leave room for the trailer to cut inside turns. Stop on clear, firm ground and press **Unload**. Each passenger reverses and moves aside before the next is released. **Stow** cancels the remaining loading queue after a machine already on the ramp finishes.

FleetMind shares profile access, assignments, approach planning and lane reservations. Normal travel, work orders and tool actions retain their own drivers. A blocked approach retries with a local detour and then releases the assignment. Tight spaces and occupied exits can still require repositioning.

## Successive pours and buried stone

Ground, stock bins, heaps in tools and vehicle beds, and the continuous stream surface share the material recipes in `src/materials.js` and grain shading in `src/earthlook.js`. The recipe controls grain relief, clods, fibre, stone roundness and damp sheen. Texture coordinates follow the world or the moving tool. Packed roads, turf, snow and cut faces keep their own responses. Close-up relief fades with distance.

A new sand cap rests over existing stone. The ground solver limits a slide of fine fill to the available layer before reconsidering the exposed stone. Stationary rocks stay at their support height as sand rises, become unavailable while buried and settle down when the support is cut. Truck and bucket columns remember the stone surface beneath a finer layer. Their close-up fragments remain at their previous height until the new fill hides them. Restoring the surface adds no cargo.

Run `node --test tests/burial.mjs` for the recipe, cover, slope, digging and container checks. For a visual check, place gravel, rubble and sand at three overlapping points in one truck. Tip or cut away the top layer, then repeat with sand over a boulder in each map. Check for lifting, a reveal bounce, or a change to a glossy surface. The model uses height columns and sampled visible pieces. It does not track the position of every individual buried grain.

## Build 19.3 gravel audit

Loose aggregate now draws from the same distribution of stone shades on terrain, during a pour and in a load. Nearby deposits and buckets use the same contact shadow profile. The visible piece count falls with distance and device quality. The size of each piece and the stored amount stay fixed. Compacting the ground beds the stones down. A fresh bite carries its own moisture into the surface, even over wetter cargo.

Use a gravel tap on damp ground to test the hand bucket. Only sand should stamp a castle. Check the individual grains at the start and end of a pour. Compare bin 03 with a loader bucket, a truck bed and the tipped pile at similar zoom. Repeat with crushed stone, road base and rubble. The old look switch has been retired. The badge displays b19.3a. A tab that starts with cached code can offer Reload for update once the new files are ready.

Run node --test tests/gravel.mjs for coverage of the hand bucket, moisture, close and distant trickles, contact shading and compaction.

## Build 19.8 · Backing and wheel travel

The [California combination vehicle guide](https://qr.dmv.ca.gov/portal/driver-education-and-safety/special-interest-driver-guides/truck-drivers/) describes setting the bend, following the trailer and pulling up to reposition. The [reversing control study](https://www.mdpi.com/2076-3417/11/22/10634) separates tracking from hitch stabilization. Excavate uses its own simplified low-speed model with a hitch over the drive tandem and a passive axle group.

All four rigs share signed pin travel. Over a small step the trailer turns by approximately **ds sin(bend) / L**, where L is the kingpin-to-bogie length. A wheel at lateral distance x rolls **(bogie travel − x × trailer yaw change) / wheel radius** radians. Rotation belongs to the wheel hub. The tube carries suspension roll and stays square to the frame. Body shake cannot power a parked tire.

The local planner fits two reverse arcs and, if necessary, a forward setup. It checks the rig against traffic, bounds and ground before accepting. Extra hitch feedback follows the planned bend as actual grip and load change. FleetMind time-slices difficult searches and the general turn planner handles obstacles. A failed rear approach cancels the tipping step. The point sets position, while the driver chooses the entry heading. Sharp turns still involve lateral tire scrub on fixed multi-axle groups. The game does not model individual tire deformation.

Run `node --test tests/backing.mjs` for repeated parking, an offset or bent start, varying grip, contact checks, cab targeting, ramp clearance and manual recovery.
