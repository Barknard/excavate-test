# Excavate • From the cut to the stockpile

A gravel bucket should still look like gravel when it tips. A second scoop should have its own arrangement. The game gives each recipe a stable set of properties and gives each load its own pattern. A shallow top layer controls what is exposed. Separate inventories track the quantity carried.

## 1. Grains, fragments and clods

In [USDA soil terminology](https://efotg.sc.egov.usda.gov/references/public/va/MidAtlanticNMHdbk.pdf#page=47), sand spans 0.05 to 2 mm in diameter. Silt and clay are finer. A visible lump can contain thousands of particles. Rock fragments, grains, wet clods and the parcels used to simulate them are different things. A game camera cannot show every individual grain in a truck.

GROUND in src/materials.js records the colour at three moisture states, density, moisture response, slopes, erosion and settling. GRADES adds a fixed range of visible sizes, roundness, thickness, resistance to rolling, coverage, roughness, spread and break resistance. The same definition drives near-view stones on the ground, in flight and at rest in a tool. An individual piece uses the radius r = r₀ [a + (b − a) u] with u between 0 and 1. The shape, orientation and exposure change its apparent width and height. The table gives the base diameter range before that deformation. Dust, grains finer than a pixel, mixed fines and distant views use grouped samples. Snow, asphalt, rubble, concrete and emulsion are gameplay recipes outside the soil texture classification.

Repeatedly sampling a single tile makes small details recur. [Mikkelsen’s real-time tiling paper](https://jcgt.org/published/0011/03/05/paper-lowres.pdf#page=1) explains that problem. Excavate varies the sampling origin by load and distorts coordinates with a continuous field. It keeps terrain detail in world coordinates and cargo detail in the moving container. Fresh pours replace covered pieces over a range of depths. Still pieces keep their identities. These are lightweight approximations of texture variation.

## 2. What makes a bucket bite

[Mohr–Coulomb shear strength](https://www.fhwa.dot.gov/engineering/geotech/pubs/gec12/nhi16009_v1.pdf#page=166) in effective stresses can be written τf = c′ + (σn − u) tan φ′. Here c′ is effective cohesion, σn is total normal stress, u is pore water pressure and φ′ is the friction angle. Drained and undrained parameters are not interchangeable. Moisture alone cannot determine pore pressure.

The [NASA excavation course](https://ntrs.nasa.gov/api/citations/20240004498/downloads/ASCE%20Short%20Course%20Excavation%20STRIVES.pdf#page=19) describes Reece’s cutting model. In a common per-width form with surcharge pressure q, F / w = γ d² Nγ + c d Nc + q d Nq. The blade width is w, cut depth is d and γ is soil unit weight. The N factors depend on tool geometry and friction. Doubling d quadruples the soil-weight term at fixed geometry. A breaker, a narrow tooth and a broad blade do different work.

### The game calculation

The game uses a dimensionless resistance estimate. It interpolates each dry, optimum and saturated value separately. The middle knot is mPeak × mMax. The final knot is mMax. At a cell, p is packing divided by 255, d is the numerical cut depth in game metres, and hc is a calibrated standing-height term. The stored density ρ is in kg/m³.

- Normal term N = (ρ / 1600) × min(d, 1.5) × (0.55 + 0.9 p)
- Cohesion term C = hc × [0.12 + 1.76 min(p, 0.5)]
- Effort E = hardness × (0.55 + 0.9 p) + 0.62 × (C + N tan φ)
- Interlock I = coverage × nominal radius / cell width
- Fraction removed f = 1 / [1 + (0.46 E + 0.31 I) (1 + 0.76 × spread × local roughness)]

Roughness ranges from −1 to 1. The excavator plans its path using E at a representative 0.31 m depth. Teeth and blades then evaluate the local response for the actual depth. The cutter also respects bucket room, bedrock, cured concrete and breaker overrides. The coefficients are game tuning. No hydraulic force, pore-pressure field or calibrated tool stress is inferred. A 0.30 m cut into half-packed material at moisture 0.10 gives the effort column below. A higher number means more resistance.

## 3. Pouring and settling

The [heap-flow experiments by Fan and colleagues](https://faculty.mccormick.northwestern.edu/richard-lueptow/docs/pre-heap-fan-12.pdf#page=1) show that particle size, flow rate and heap growth affect segregation. [Florida DOT’s stockpile diagrams](https://fdotwww.blob.core.windows.net/sitefinity/docs/default-source/materials/laboratory/geotechnical/aggregates/programs/stockpile_sampling.pdf#page=1) illustrate the accumulation of fines near the feed point while larger pieces travel further. A completely bare circle in the centre of every load was a rendering fault.

The game deposits material at its actual impact point with unequal shoulders. It normalises the positive weights so that Δhᵢ = (V / unit scale) wᵢ / Σw. A neighbour at distance L receives material when the height difference exceeds roughly L tan θ plus the local hold term. θ is the current loose angle. Moisture, irregular grip, tilt, wall contact and the receiving geometry change the result. Bulk transfers subtract from one column and add to its neighbour. A wet film uses a flatter limit. Mud and fresh concrete resist shearing and level more slowly. A steel bed begins to release according to min(maxBreak, atan(steel × tan φ) + stick × hc).

Visible stones follow the moving surface. Coarser pieces travel farther under the same flow impulse. The upper fragments are visual samples of the depth field. They do not add extra volume. A thin new deposit increasingly covers an old surface according to 1 − exp(−added depth / visible depth). The visible depth in the incoming container calculation is 0.006 + 0.44 r₀. On the ground a 0.004 m cover threshold and a stack of buried layers preserve the material revealed by the next cut.

## 4. Accounting and water

The conserved game quantity is the sum of column depths, with separate accounts for cargo, flying parcels and suspended sediment. A height sum S corresponds to a geometric volume S × cell width² on a uniform grid. For a container of capacity K with n cells and calibrated full depth H, the carrier scale is K / (n H). The game apportions cut material by the layers crossed, then debits the material present at the lip where possible. The remaining inventory supplies the rest. A torn turf load becomes soil. Broken native rock can become gravel. The mixer can intentionally change its output recipe.

[USGS sediment transport research](https://pubs.usgs.gov/pp/0562k/report.pdf#page=11) relates bed shear to incipient motion through the Shields parameter Θ = τb / [(ρs − ρw) g D]. D is physical grain diameter. This guide uses that relation as context for the existing material-specific erosion and settling thresholds. The game tracks coarse and fine sediment separately and approximates wetness. It does not substitute the oversized visual grain radius into that physical formula.

[The FHWA earthwork guide](https://highways.fhwa.dot.gov/federal-lands/pddm/dpg/earthwork-design) distinguishes excavated, loose and compacted volumes. If dry solids mass is fixed, ρdry,1 V₁ = ρdry,2 V₂. The game keeps conserved load units instead of introducing an uncalibrated swell factor. Packing changes resistance, grip and surface relief. Density influences effort and vehicle response. Moisture is averaged within the carrier. Deep pieces are not tracked as independent rigid bodies. The model is for play and visual comparison, unsuitable for site design or equipment sizing.

## 5. The 20 recipes

All values below are the actual game settings. The visible diameter is in game millimetres and may represent a clump. Loose angles are in degrees for dry, optimum and saturated states. Film, curing and submerged overrides can supersede those angles. Density is a gameplay estimate.

| Recipe | Visible diameter | Density kg/m³ | Loose angles | Effort |
|---|---:|---:|---|---:|
| Sand | 9–32 | 1600 | 32 / 42 / 16 | 0.22 |
| Soil | 26–152 | 1350 | 34 / 41 / 24 | 0.42 |
| Gravel | 29–109 | 1750 | 39 / 40 / 37 | 0.47 |
| Clay | 60–220 | 1830 | 38 / 44 / 24 | 1.51 |
| Snow | 42–185 | 290 | 35 / 48 / 28 | 0.14 |
| Mud | 35–159 | 1640 | 33 / 36 / 24 | 0.33 |
| Rock | 85–307 | 2520 | 40 / 42 / 40 | 1.26 |
| Red rock | 59–319 | 2390 | 40 / 42 / 40 | 1.16 |
| Grass | 26–152 | 1150 | 36 / 46 / 27 | 0.51 |
| Asphalt | 19–77 | 2280 | 38 / 40 / 38 | 0.73 |
| Grey clay | 60–191 | 1920 | 36 / 42 / 18 | 1.22 |
| Silt | 7–41 | 1320 | 30 / 39 / 12 | 0.16 |
| Coarse sand | 13–58 | 1700 | 35 / 43 / 23 | 0.31 |
| Peat | 38–158 | 660 | 34 / 43 / 21 | 0.23 |
| Cobbles | 115–263 | 1940 | 31 / 33 / 29 | 0.73 |
| Crushed stone | 34–144 | 1830 | 43 / 46 / 38 | 0.60 |
| Road base | 17–115 | 2050 | 37 / 48 / 30 | 0.56 |
| Concrete | 17–67 | 2360 | 8 / 7 / 6 | 0.10 |
| Rubble | 74–385 | 1650 | 44 / 45 / 39 | 0.81 |
| Asphalt emulsion | film | 1020 | 38 / 40 / 38 | 0.12 |

## 6. Verification and limits

The regression suite in tests/cargo.mjs checks all 20 recipes, moisture endpoints, volume during tilt, unloading, refill variation, a blade crossing two materials, stationary vehicles, the visible surface and wet contact. A layered cut takes gravel and soil, partially empties, receives rubble and empties again. The test compares each returned amount to its own contribution. Four consecutive gravel loads use the same centred input and must keep pieces at the crown while changing layout.

The amount in the carrier is authoritative. It preserves constituent totals, with the leading type still used for routing, sound and approximate load behaviour. Display particles can be replaced when buried and do not track every stone from mine to road. A close ground patch uses a capped sample budget of 1,300, 3,300 or 6,000 pieces depending on quality. At a distance, detail comes mainly from the surface shader. Angles measured from a screenshot include the camera projection and are not laboratory measurements.
