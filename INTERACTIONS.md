# Excavate 19.5 • Material handling and water audit

## Scope and method

The test suite exercises ground state and transfer directly. Browser checks cover actual rendering, camera movement, loading, picking and touch. The goal is to catch losses of material, surprising changes of kind and first-view stalls. These checks cannot certify a photographed appearance or perform field calibration.

The [US Army Corps of Engineers HEC-RAS sediment manual, section 2.6.3.3](https://www.hec.usace.army.mil/software/hec-ras/documentation/HEC-RAS%201D%20Sediment%20Transport-v6.4.1.pdf#page=330) describes exchange between an active layer and its substrate. Excavate uses a simpler rule. Each erosion event can take only the exposed layer. The next event evaluates the new surface. This limits breakthrough and retains the difference between a mobile deposit and its bearing layer.

## Findings reproduced before correction

| Scenario | Previous result | New behaviour |
|---|---|---|
| Same submerged tyre pass on 20 beds | Exactly 0.16 summed cell heights lifted from each | Erodibility, compaction, available thickness, depth of water and concrete cure constrain stirring |
| Current against 2 mm silt over rock | About 9 mm lifted with the wrong composition | First pass entrains only 2 mm of silt. Test also covers 6 mm |
| Wet cut through the last 10 mm of silt | An additional 1.6 mm came out of the stone as silt | Cloud drawn only from remaining accessible source material |
| Wave across an empty bin | 23 mm of scour through the floor | Bank erosion, bed erosion, piping and wheel stirring share the floor limit |
| Pan out and back | A 2 mm deposit retained height but lost identity | Fine tiles retain the thickness and kind of a dusting |
| Pond 2 m to the side of a dry road centre | Project went on to request a grader | Drainage check includes the full 6 m grading footprint |
| Drill crossing gravel and clay | The entire spoil ring became clay | Return each cut component to the shoulders |
| Rolling a gravel crown over clay | Clay rose where gravel should have spread | Low cells receive the displaced gravel, subject to the available cut |

The same component accounting applies to the grader, snowplow, wheel grooves, finger furrows, pokes and bank slumps. The dry slope solver moves one layer per transfer. The mixed blade path keeps its measured fractions when laying windrows. Visual trickles can show the largest fraction.

## Test coverage and limits

* Run `node --test tests/interaction.mjs` for the cases above. The matrix checks all 20 types on 0.125 m and 1/6 m grids through a submerged bite, load, redump and 20 simulation steps. It counts bed plus suspended mass, carried material and exported sediment. Fines are part of total suspended mass.
* Existing tests cover all 400 ordered bed/cargo pairs, buried layers, turf removal, wetting, emulsion, concrete, shear, contact, settling, tipping, rock burial, remote operations, well pressure and wake-up after disturbance.
* The seed 123 travel test checks the lake, shore and three river reaches over 45 simulation steps each. It compares every cell's water depth and bed height. Four directional shifts also compare the streamed grit and roughness with full recomputation.
* Quantities use height sums internally. Multiply by cell area for cubic metres. Equal numeric capacities on grids of different spacing can represent different physical volumes. The two suspended fractions each track one dominant material. The bounded cache eventually reduces distant detail, and inactive tiles settle their suspended load when stored. Very thin mixed deposits can still merge. The road project assumes external material supply and uses tuned grading and compaction. A single heightfield cannot represent overhangs.

## River boundaries

The first test of a cut and small pour at seed 123 halfway downriver passed the idle check, then moved the water more than 1 cm in 2,515 cells over 16 m away. A single disturbance was activating every window inlet and outlet. Peak remote displacement reached 50.7 mm.

The [HEC-RAS guide to water-level boundaries](https://www.hec.usace.army.mil/confluence/rasdocs/r2dum/6.2/boundary-and-initial-conditions-for-2d-flow-areas/external-boundary-conditions) informed the change. Only locally active blocks now exchange water at a moving window edge. The upstream side replenishes deficits, and the downstream side releases excess and its share of suspended mass. A 2 mm tolerance dampens film noise. The actual headwater spring retains its discharge and backwater logic.

In a repeat after 90 idle steps and 90 disturbed steps, zero distant cells exceeded 1 cm. The largest departure anywhere on the sampled river surface was 4.84 mm. The bed changed by 106.5 mm locally and sediment entered suspension. The lake control was also stable before the cut with a 5.49 mm peak surface response afterwards. This is a local real-time approximation. Transient behaviour under a full river dam, storms or many distant sites can differ from field conditions.

## Screen use and navigation

The 1280 × 800 tray went from 210 to 125 CSS pixels high. Short landscape screens use one 63 px strip. The desktop fleet filters list 7 digging, 8 hauling, 5 road, 2 lifting and 5 support vehicles in Preserve. Narrower screens provide the same groups in a menu. Arrow controls, the mouse wheel and touch scroll the strips. Selecting the conventional tractor left the camera target unchanged. The layout check sampled widths of 1280, 1100, 1024, 960, 844, 390 and 320 px.

## Panning performance

On an RTX 3060, 1280 × 800, seed 123, three timed 9 s sweeps showed first-use shader compilation, terrain transfer and nearby stone generation overlapping. Prepare graphics including wildlife before play, stream roughness with incoming terrain, bulk-copy overlapping cells, retain world-space stone instances for the handoff frame, reuse the close patch over small camera movements and avoid resizing a matching WebGL buffer.

The depot run improved from 15.2 to 11.2 ms at p95 and from 84.8 to 32.9 ms worst. The crossing improved from 69.8 to 10.6 ms worst. The final lake loop still had five frames over 33 ms, worst 100.9 ms, while a previous run had zero. The slowest frames were outside measured simulation work. This is a remaining profiling target. Continuous 60 fps is unproven.

All 82 tests, TypeScript, Vite, kernel comparison and offline Chromium checks at 960 × 600 and 1024 × 768 passed. Physical tablets are untested. Vite warned about the 1.59 MB minified main bundle.
