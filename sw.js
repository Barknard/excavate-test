// Keeps Excavate playable offline once it has been opened from the website.
const CACHE = 'excavate-test-18.1';
const FILES = ['./', './index.html', './manifest.webmanifest', './vendor/three.min.js',
  './src/framework/world.js', './src/framework/earth.js', './src/framework/quality.js', './src/framework/fleet.js', './src/palette.js',
  './src/earthlook.js',
  './media/ground/sandy_gravel_diff_1k.jpg',
  './media/ground/sandy_gravel_nor_gl_1k.jpg',
  './media/ground/farm_soil_diff_1k.jpg',
  './media/ground/farm_soil_nor_gl_1k.jpg',
  './media/ground/excavated_soil_wall_diff_1k.jpg',
  './media/ground/excavated_soil_wall_nor_gl_1k.jpg',
  './src/audio.js', './src/animals.js', './src/beacon.js', './src/crane.js', './src/cursors.js', './src/daylight.js', './src/detail.js', './src/excavator.js', './src/fleetdetail.js',
  './src/grains.js', './src/ride.js', './src/contact.js', './src/stopsign.js', './src/jobring.js', './src/teamup.js', './src/pourpick.js', './src/biomes.js', './src/flora.js', './src/fell.js', './src/merge.js', './src/travel.js', './src/convoy.js','./src/goodnight.js', './src/rotate.js', './src/fullscreen.js', './src/homescreen.js', './src/nav.js', './src/tbicons.js', './src/extras.js', './src/hose.js', './src/input.js', './src/depthgauge.js', './src/main.js', './src/machines/strain.js', './src/machines/slide.js', './src/machines/shift.js', './src/machines/plant.js', './src/approach.js', './src/rightofway.js', './src/haulloop.js', './src/machines/profile.js', './src/handdrive.js', './src/airbrush.js', './src/roadline.js', './src/bite.js', './src/loadheap.js', './src/mpm.js', './src/tooldepth.js', './src/season.js', './src/armclip.js', './src/lanework.js', './src/machines/pump.js', './src/hull.js', './src/winch.js', './src/lights.js', './src/falls.js', './src/geology.js', './src/orderlog.js', './src/ground.js', './src/damp.js', './src/playlog.js', './src/marker.js', './src/parent.js',
  './src/particles.js', './src/scenery.js', './src/sim.js', './src/terrain.js', './src/terraintex.js', './src/scatter.js', './src/toolbar.js',
  './src/chunks.js', './src/simwindow.js', './src/windowterrain.js', './src/farterrain.js', './src/preserve.js',
  './src/toon.js', './src/paint.js', './src/region.js', './src/team.js', './src/vehicles.js', './src/feller.js', './src/waterfx.js', './src/crew.js', './src/radio.js', './src/ambience.js', './src/weather.js', './src/foreman.js', './src/build.js', './src/buildplan.js', './src/buildjob.js', './src/sitecards.js',
  './src/materials.js', './src/version.js', './src/machines/kit.js', './src/machines/machine.js', './src/machines/actions.js', './src/machines/bulldozer.js', './src/machines/grader.js', './src/machines/loaderbase.js', './src/machines/wheelloader.js', './src/machines/skidsteer.js', './src/machines/backhoe.js', './src/machines/truckbase.js', './src/machines/dumptruck.js', './src/machines/mixer.js', './src/machines/watertruck.js', './src/machines/flatbed.js', './src/machines/roller.js', './src/machines/logtruck.js', './src/machines/rockbreaker.js', './src/machines/snowplow.js', './src/machines/pickup.js', './src/machines/driller.js', './src/scenes/kit.js', './src/scenes/index.js', './src/scenes/lake.js', './src/scenes/road.js', './src/scenes/hill.js', './src/scenes/nature.js', './src/scenes/castle.js', './src/scenes/quarry.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('excavate-test-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || e.request.headers.has('range')) return;   // video streams by ranges: leave those to the browser
  // network first so updates arrive, cache when offline
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    if (r.ok && new URL(e.request.url).origin === location.origin) caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(e.request)) || (e.request.mode === 'navigate' ? cache.match('./index.html') : Response.error());
  }));
});
