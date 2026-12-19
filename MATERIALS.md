# Build 19 · Materials and water

## What to try

**Bramble** is the default in both worlds. Choose **Bloom** and drag over bare soil beyond the marked depot. The [optional Strata Forge fleet](https://barknard.github.io/excavate-test/index.html?preserve=1&skip=1&grow=1&forge=1) keeps the ringed core and its **Pave** command. See the [container and material audit](FIELD-NOTES.md) for the limits of the simulation.

**Lay a road.** Spread road base over dirt, dampen it and run the roller over it. For a heavy surface, place hot mix and compact it. For a thin liquid coat, choose **Asphalt emulsion** on dry ground. It runs to low spots, stops flowing after about 14 simulation seconds and bonds by 45 seconds. To try the chip spreader over the coat, add `&chips=1` to the Preserve test URL. Drive across loose gravel or cobbles to refill its hopper once it is low. A road reclaimer cuts a shallow strip and redistributes eligible aggregate as road base.

**Compare the banks.** Put silt on one side of a stream and coarse sand on the other. Drop a load into the water and watch the suspended colour travel and settle. Dig into the bank, then drive through the wet cut. The same moisture and compaction fields affect grip, tyre sink, deposition and the surface appearance.

**Test a slab.** Pour fresh concrete. Compare a cut now with one after roughly 150 seconds of simulation. Cold or severe drying can slow it. Try the breaker on the hardened slab.

## Audit of the complete ground palette

| Material | Placement, load and terrain response | Water and traffic |
|---|---|---|
| Sand | Free-running grains. A damp tap can hold a mould. | A submerged load throws a small plume. Saturation weakens the pile. |
| Soil | Mixed grains and clods. Torn sod returns as soil. | Packs when damp and loses strength when soaked. |
| Gravel | Loose, early rolling aggregate. | Drains quickly with little sediment. Can feed the chip hopper. |
| Red clay | Sticky, cohesive cuts. Slabs hang in a tipping bed. | Slow infiltration, slick when wet. Padfoot compaction. |
| Snow | Light, soft heaps. The plough can move them. | Wet slush loses grip. No mineral plume on deposit. |
| Mud | High initial moisture and a broad, low deposit. | Deep wheel sink and a strong plume when disturbed. |
| Rock | Resists digging. A breaker produces aggregate. | Firm and minimally erodible. |
| Red rock | A separate rock colour with the same hard-rock family. | Minimal absorption and no bucket cloud. |
| Grass | Converts the top 6 cm of suitable ground into turf without adding height. Loose grass cargo becomes soil. | No laying through standing water or over rock, paving, concrete or snow. |
| Asphalt hot mix | Dry aggregate placement. Loose mix gives under traffic. | Rolling increases support. Low permeability. |
| Grey clay | Distinct moisture limit, sticky cuts and heavy dumps. | Slow erosion, wet grip loss and padfoot response. |
| Silt | Fine, easily disturbed deposits. | The strongest initial sediment cloud and particularly slow settling. |
| Coarse sand | More ballistic grains than fine sand. | Drains quickly with less clouding and faster settling. |
| Peat | Soft clods with low load support. | Holds moisture and compresses poorly under the drum. |
| Cobbles | Large rolling stones with increased cut resistance. | Fast settling and minimal fines. Can supply chips. |
| Crushed stone | Angular, steeper heaps and less rolling than cobbles. | Interlocks under compaction. The spreader meters it from a finite load. |
| Road base | Graded material for a firm sublayer. | Damp compaction is most effective. Less permeable than gravel. |
| Concrete | Wet spread with an accelerated set. The blade stops cutting at 55% cure. | Strength rises over time. Breaking a slab makes rubble. |
| Rubble | Chunky broken material and a steep heap. | Permeable with limited fines. Reclaimable into road base. |
| Asphalt emulsion | Thin liquid treatment for exposed ground. Settles and darkens into a bonded asphalt skin. | Flows down a dry slope and avoids standing water. |

The source [ground registry](src/materials.js) defines delivery moisture, airborne share and two submerged disturbance rates. [Earth layers](src/framework/earth.js) handle buried materials and curing. [The solver](src/sim.js) also tracks free water, suspended fines and coarse sediment separately from ground. Deposition, cutting and dumping use the same ground identities. Mixed machine loads can still use a dominant material.

## Water and performance

The near water surface uses depth-dependent transmission, a moving sky reflection, ripples, rain, sediment colour and foam driven by current speed, depth and shear. The two upper tiers add a projected map of tree crowns and up to four local wakes. On high quality up to 3.9 million pixels, a single framebuffer copy lets ripples refract the visible bed. The lower-cost path uses transparent blending. These are approximations. The game does not ray trace every reflected object or resolve a full three-dimensional fluid volume.

Preserve updates active remote jobs at 30 Hz using extra patches of fine terrain. Wells can stay active. Up to six recent pour regions remain active for about 30 seconds for water or 46 seconds for emulsion, with a short grace period. Distant inactive ground uses coarse or stored state. The whole map does not run the fine solver continuously. Narrow seams and changes in simulation frequency can still affect a tool footprint or a current.

## Evidence and limits

Run `npm test`. [World tests](tests/world.mjs) cover all 400 ordered bed/load pairs for layer recovery, a second 400 for submerged deposition volume, 60 tipping cases, wetting, drying, terrain seeds and remote handoff. The pair tests exercise the lower-level solver. The turf and emulsion brushes have separate surface rules. These tests do not certify every sequence of tools, weather, seasons and multiplayer-style team jobs.

The coefficients and times are scaled for play. There is no chemical binder model, continuous temperature-based asphalt cooling, individual grass root simulation or laboratory calibration. The road treatment split draws on [FHWA paving mixtures](https://www.fhwa.dot.gov/INNOVATION/everydaycounts/edc-1/wma-faqs.cfm) and [MnDOT on bituminous emulsions](https://www.dot.state.mn.us/materials/bituminousdocs/mndot-bituminous-manual.pdf#page=51). Other references include [Penn State turf establishment](https://extension.psu.edu/lawn-establishment), [FHWA reclaimed concrete](https://www.fhwa.dot.gov/publications/research/infrastructure/structures/97148/rcc3.cfm), [NSIDC snow density](https://nsidc.org/learn/cryosphere-glossary/snow-density) and [University of Minnesota soil compaction](https://blog-crop-news.extension.umn.edu/2022/01/strategic-farming-lets-talk-crops_18.html).

Water references include [USGS sediment transport](https://www.usgs.gov/water-science-school/science/sediment-and-suspended-sediment), [River Habitat Survey on riffles and pools](https://www.riverhabitatsurvey.org/RHSfiles/RHSmanual/SectionCRifflesPoolsPointBars.html), [NVIDIA on refraction](https://developer.nvidia.com/gpugems/gpugems2/part-ii-shading-lighting-and-shadows/chapter-19-generic-refraction-simulation) and [shallow-water light patterns](https://developer.nvidia.com/gpugems/gpugems/part-i-natural-effects/chapter-2-rendering-water-caustics).

## Regional Preserve update · container inspection

The reference gallery uses 20 forced material transfers, two capture phases and matched camera framing in the same truck. Each run starts at 49 units and is topped up to 116 of 140 for its settled view. Placement, daylight and timing can vary. Turf and emulsion are diagnostic cases. Intact turf is ground cover, and tack coat is normally sprayed. Separate fixed-light captures compare the excavator, wheel loader, backhoe, skid steer and dump truck at 35% and 92% fill. The tilt tests cover all recipes, volume, contact and emptying.

- [Pier Mac product photographs](https://piermac.ca/product-images/) and [Ashcraft quarry loading](https://www.ashcraftsandandgravel.com/newpage) inform grain sizes, rounded cobbles, crushed faces and fines. [Sand loading footage](https://www.youtube.com/watch?v=Umx76NPQFZs) is useful for comparing the stream width to the bucket.
- [Maryland Extension](https://extension.umd.edu/resource/soil-basics-texture-structure-and-pore-space), [Agriculture Victoria](https://agriculture.vic.gov.au/farm-management/water/irrigation/irrigation-factsheets-and-resources/determining-soil-texture-using-ribboning) and [Laflora](https://laflora.lv/en) inform clod structure, cohesive clay, moist fines and fibrous peat.
- [Toronto winter operations](https://www.toronto.ca/home/media-room/video-b-roll-images/snow-clearing-removal/) and [wet spoil loading](https://www.youtube.com/watch?v=3F8u8GmPpCY) provide contrasting examples of snow and heavy mud.
- [Hot mix loading](https://pavementinteractive.org/trucking-along-hauling-pavement-mixes/), [tack coats](https://www.asphaltmagazine.com/tackling-tack-coats/), [concrete chute](https://www.concreteconnect.co.uk/news/concrete-volumes-hit-62-year-low-warns-mpa) and [demolition loading](https://www.quindio.gov.co/socializan-inicio-de-obras-de-mejoramiento-de-la-red-vial-del-municipio-de-la-tebaida) informed the paving materials.

The Regional Preserve release used clusters of fragments over a continuous load. Its paired captures remain the baseline for the next comparison. No external reference media is bundled.

## Build 19 · Material transport rebuild

A parcel now keeps its accepted volume, local impact point, recipe and moisture until the next container update. Up to 64 separate catches can be resolved per update. Any additional volume follows the normal heap deposit path. The depth grid still owns the cargo. This makes tipping, inter-machine transfers and the mixer hopper independent of the number of visible stones.

- [Shallow Sand Equations](https://pubmed.ncbi.nlm.nih.gov/31567091/) informed the choice to keep a bulk depth field. The game moves a separate layer of surface fragments with the flow across those cells. A local spatial hash and pairwise corrections draw on [Macklin and colleagues](https://henriquetmaia.github.io/pdf/papers/macklin2014.pdf#page=7). The grains settle, shade nearby surfaces and sleep. Deep packing and fracture are approximated.
- Close pours use instanced fragments, fine specks and a connected surface extracted from the moving parcels. The [surface nets overview](https://guangyancai.github.io/isoext/surface_nets.html) informed the contouring. The same geometry path handles the mixer hose. Contact samples disappear when their material is received.
- The [SPH tutorial on cohesion and adhesion](https://animation.rwth-aachen.de/media/papers/64/2019-EG-SPH_Tutorial.pdf#page=25) informed the visual goals for wet material. The implementation uses shear resistance, damped waves, a finer surface mesh and fading contact marks. It does not solve full fluid dynamics. The coarse surface and relief can differ near edges. The renderer reduces detail at distance and on lower tiers.
- The new comparison repeats all 20 pours and five container checks. The initial charge is centred for the rebuilt truck samples. Field lighting and capture phase can differ slightly. The strongest change is visible on the gravel, cobbles and rubble. Fine sand can still look like a rope, and the organic recipes need better fibres.

Run `node --test tests/cargo.mjs` on Node 24 for the volume, impact, topology, rest, reset and hose checks. For a manual check, follow a loaded tool through a tilt and zoom change. Watch the inside corners, the lip and the space behind the tool as it moves. After unloading, no surface or suspended cluster should remain.

## Build 19 · Shared grading and digging

[Read the soil science, game equations, source notes and calibration table](SOIL-SCIENCE.md). Material identity now carries through mixed cuts, shovel loads and partial dumps. A blade places each type in the windrow. A new fill receives a fresh stable surface pattern. The ground and the carriers share the same colour table, loose pieces and physical texture spacing. Freshly exposed contacts have less colour blending. The earlier comparison above describes the previous release.
