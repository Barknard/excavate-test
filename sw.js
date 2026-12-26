// Keeps Excavate playable offline once it has been opened from the website.
const PREFIX = self.location.pathname.startsWith('/excavate/') ? 'excavate-v' : 'excavate-test-';
const CACHE = PREFIX+'216-loader-coordination-premiere';
const FILES = [
  './sounds/f-hoist.mp3', './sounds/f-chain.mp3',
  './src/crossings.js',
  './src/environment.js',
  './src/framework/cargo.js',
  './src/framework/docking.js', './src/framework/operators.js', './src/framework/positioning.js', './src/machines/positioning.js', './src/framework/shuttle.js',
  './src/framework/forces.js',
  './src/framework/lanes.js',
  './src/framework/lifting.js',
  './src/framework/streams.js',
  './src/lifts.js', './src/guides.js',
  './src/sediment.js',
  './src/site-store.js',
  './src/site-worker.js',
  './src/site.js',
  './src/subsoil.js',
  './src/supplies.js',
  './media/steep-ridge.jpg','./src/livery.js','./src/machines/trencher.js','./src/machines/crawler.js','./src/trenching.js','./src/framework/obstruction.js','./src/framework/maneuver.js','./src/framework/chassis.js','./src/framework/vehicle-profiles.js','./src/framework/hitch.js','./src/rig.js','./src/machines/atlas.js','./src/workzone.js','./src/dispatch.js','./src/framework/schedule.js','./src/fieldorders.js','./src/roadjob.js','./src/fleetmind.js','./src/machines/semi.js','./src/transport.js','./src/transportpanel.js','./', './index.html', './play.html', './film/poster.jpg', './film/english.vtt', './manifest.webmanifest', './vendor/three.min.js',
  './src/framework/terrain-index.js','./src/framework/flow.wasm','./src/framework/flow.js','./src/framework/terrain.wasm', './src/framework/kernel.js',
  './src/framework/world.js', './src/framework/earth.js', './src/framework/quality.js', './src/framework/fleet.js', './src/palette.js',
  './src/strata.js',
  './media/ground/asphalt_01_Diffuse.webp',
  './media/ground/asphalt_01_nor_gl.webp',
  './media/ground/brown_mud_03_Diffuse.webp',
  './media/ground/brown_mud_03_nor_gl.webp',
  './media/ground/forest_floor_Diffuse.webp',
  './media/ground/forest_floor_nor_gl.webp',
  './media/ground/gravel_stones_Diffuse.webp',
  './media/ground/gravel_stones_nor_gl.webp',
  './media/ground/mud_cracked_dry_03_Diffuse.webp',
  './media/ground/mud_cracked_dry_03_nor_gl.webp',
  './media/ground/river_small_rocks_Diffuse.webp',
  './media/ground/river_small_rocks_nor_gl.webp',
  './media/ground/rock_ground_Diffuse.webp',
  './media/ground/rock_ground_nor_gl.webp',
  './media/ground/sand_02_Diffuse.webp',
  './media/ground/sand_02_nor_gl.webp',
  './src/earthlook.js', './src/waterlook.js',
  './media/ground/sandy_gravel_diff_1k.jpg',
  './media/ground/sandy_gravel_nor_gl_1k.jpg',
  './media/ground/farm_soil_diff_1k.jpg',
  './media/ground/farm_soil_nor_gl_1k.jpg',
  './media/ground/excavated_soil_wall_diff_1k.jpg',
  './media/ground/excavated_soil_wall_nor_gl_1k.jpg',
  './src/audio.js', './src/animals.js', './src/beacon.js', './src/crane.js', './src/cursors.js', './src/daylight.js', './src/detail.js', './src/excavator.js', './src/fleetdetail.js',
  './src/grains.js', './src/ride.js', './src/support.js', './src/contact.js', './src/stopsign.js', './src/jobring.js', './src/teamup.js', './src/pourpick.js', './src/biomes.js', './src/flora.js', './src/fell.js', './src/merge.js', './src/travel.js', './src/convoy.js','./src/goodnight.js', './src/mobile.js', './src/mobile.css', './src/fullscreen.js', './src/homescreen.js', './src/nav.js', './src/tbicons.js', './src/extras.js', './src/hose.js', './src/input.js', './src/depthgauge.js', './src/main.js', './src/machines/strain.js', './src/machines/slide.js', './src/machines/shift.js', './src/machines/plant.js', './src/approach.js', './src/rightofway.js', './src/haulloop.js', './src/machines/profile.js', './src/handdrive.js', './src/airbrush.js', './src/roadline.js', './src/bite.js', './src/loadheap.js', './src/mpm.js', './src/tooldepth.js', './src/season.js', './src/armclip.js', './src/lanework.js', './src/machines/pump.js', './src/hull.js', './src/winch.js', './src/lights.js', './src/falls.js', './src/geology.js', './src/orderlog.js', './src/ground.js', './src/damp.js', './src/playlog.js', './src/marker.js', './src/parent.js',
  './src/particles.js', './src/scenery.js', './src/sim.js', './src/terrain.js', './src/terraintex.js', './src/scatter.js', './src/toolbar.js',
  './src/chunks.js', './src/watershed.js', './src/simwindow.js', './src/worksites.js', './src/windowterrain.js', './src/farterrain.js', './src/preserve.js',
  './src/toon.js', './src/paint.js', './src/region.js', './src/team.js', './src/vehicles.js', './src/feller.js', './src/waterfx.js', './src/crew.js', './src/radio.js', './src/ambience.js', './src/weather.js', './src/foreman.js', './src/build.js', './src/buildplan.js', './src/buildjob.js', './src/sitecards.js',
  './src/materials.js', './src/version.js', './src/machines/kit.js', './src/machines/machine.js', './src/machines/actions.js', './src/machines/bulldozer.js', './src/machines/grader.js', './src/machines/loaderbase.js', './src/machines/wheelloader.js', './src/machines/skidsteer.js', './src/machines/backhoe.js', './src/machines/truckbase.js', './src/machines/dumptruck.js', './src/machines/mixer.js', './src/machines/watertruck.js', './src/machines/flatbed.js', './src/machines/roller.js', './src/machines/roadcrew.js', './src/machines/logtruck.js', './src/machines/rockbreaker.js', './src/machines/snowplow.js', './src/machines/pickup.js', './src/machines/driller.js', './src/scenes/kit.js', './src/scenes/index.js', './src/scenes/lake.js', './src/scenes/road.js', './src/scenes/hill.js', './src/scenes/nature.js', './src/scenes/castle.js', './src/scenes/quarry.js',
  './src/depotplan.js', './src/depot.js', './src/machines/bramble.js', './src/machines/strata.js', './src/fieldaudio.js', './src/cargolook.js', './src/granular.js', './src/isoflow.js', './src/softload.js', './src/paste.js',
  './sounds/f-falls.mp3', './sounds/f-pave.mp3', './sounds/f-stone.mp3', './sounds/f-sod.mp3', './sounds/f-loam.mp3',
  './src/lessonvoice.js',
  './sounds/bill-click-hello.mp3', './sounds/bill-click-bucket.mp3', './sounds/bill-click-sand.mp3', './sounds/bill-click-shovel.mp3', './sounds/bill-click-water.mp3', './sounds/bill-click-pour.mp3', './sounds/bill-click-truck.mp3', './sounds/bill-click-move.mp3',
  './src/lesson.js', './sounds/bill-hello.mp3', './sounds/bill-bucket.mp3', './sounds/bill-sand.mp3',
  './sounds/bill-shovel.mp3', './sounds/bill-dig.mp3', './sounds/bill-water.mp3', './sounds/bill-pour.mp3',
  './sounds/bill-truck.mp3', './sounds/bill-move.mp3', './sounds/bill-done.mp3',
  './src/motorsound.js', './sounds/f-tread.mp3', './sounds/f-torque.mp3', './sounds/f-lug.mp3',
  './sounds/f-gas.mp3', './sounds/f-compact.mp3', './sounds/f-plant.mp3', './sounds/f-v8.mp3',
  './sounds/f-valve.mp3', './sounds/f-cut.mp3', './sounds/f-river.mp3',
  './sounds/f-load.mp3', './sounds/f-splash.mp3', './sounds/f-mud.mp3',
  './sounds/m-backhoe.mp3',
  './sounds/m-bulldozer.mp3',
  './sounds/m-dumptruck.mp3',
  './sounds/m-excavator.mp3',
  './sounds/m-feller.mp3',
  './sounds/m-flatbed.mp3',
  './sounds/m-grader.mp3',
  './sounds/m-logtruck.mp3',
  './sounds/m-mixer.mp3',
  './sounds/m-pickup.mp3',
  './sounds/m-rockbreaker.mp3',
  './sounds/m-roller.mp3',
  './sounds/m-skidsteer.mp3',
  './sounds/m-snowplow.mp3',
  './sounds/m-watertruck.mp3',
  './sounds/m-wheelloader.mp3',
  './sounds/t-gravel1.mp3',
  './sounds/t-gravel2.mp3',
  './sounds/t-gravel3.mp3',
  './sounds/t-gravel4.mp3',
  './sounds/t-log1.mp3',
  './sounds/t-log2.mp3',
  './sounds/t-log3.mp3',
  './sounds/t-log4.mp3',
  './sounds/t-log5.mp3',
  './sounds/t-mud1.mp3',
  './sounds/t-mud2.mp3',
  './sounds/t-mud3.mp3',
  './sounds/t-mud4.mp3',
  './sounds/t-mud5.mp3',
  './sounds/t-rock.mp3',
  './sounds/t-sand.mp3',
  './sounds/t-snow1.mp3',
  './sounds/t-snow2.mp3',
  './sounds/t-snow3.mp3',
  './sounds/t-snow4.mp3',
  './sounds/t-snow5.mp3',
  './sounds/t-treefall.mp3',
  './sounds/t-water.mp3',
  './sounds/x-airbrake.mp3',
  './sounds/x-beep.mp3',
  './sounds/x-pump.mp3',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map(file=>new Request(file,{cache:'reload'})))).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return;   // video streams by ranges: leave those to the browser
  // Bundled assets and source modules are versioned together on install.
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // The standalone trailer streams on demand. It must never replace
  // the cached game entry when a player visits it from the level menu.
  const trailer = new URL('./trailer/', self.location.href).pathname;
  if (url.pathname.startsWith(trailer) || url.pathname === trailer.slice(0,-1)) return;
  // Never cache the film or let a navigation to it replace a playable page.
  if (url.pathname === new URL('./film/excavate.mp4', self.location).pathname) return;
  const entry = e.request.mode === 'navigate' || url.pathname.endsWith('/sw.js');
  if (!entry && !url.search) {
    e.respondWith(caches.open(CACHE).then(async c => (await c.match(e.request)) || fetch(e.request)));
    return;
  }
  // A map link is served by the original browser game, even offline.
  // Keep its HTML separate from the trailer and never cache video bytes.
  const root = new URL('./', self.location).pathname;
  const page = url.pathname === root+'play.html' ? './play.html'
    : url.pathname === root || url.pathname === root+'index.html' ? './index.html' : null;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(e.request, {cache:'no-cache'});
      if (page && response.ok && e.request.mode === 'navigate') {
        await cache.put(page, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      return (await cache.match(page || e.request, {ignoreSearch:true})) || Response.error();
    }
  })());
});
