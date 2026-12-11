import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { projects } from './data/projects.js';
import { Terrain } from './world/Terrain.js';
import { Roads } from './world/Roads.js';
import { Helicopter } from './world/Helicopter.js';
import { Pilot } from './world/Pilot.js';
import { Dock } from './world/Dock.js';
import { Airbase, airbaseFlatSpots, airbaseAvoid } from './world/Airbase.js';
import { Jet } from './world/Jet.js';
import { BalloonBurst } from './world/BalloonBurst.js';
import { AIRBASE } from './world/Airbase.js';
import { Submarine } from './underwater/Submarine.js';
import { Underwater } from './underwater/Underwater.js';
import { Gallery } from './interior/Gallery.js';
import { Landmarks, padPositionFor, PAD_RADIUS } from './world/Landmarks.js';
import { Props } from './world/Props.js';
import { Dust } from './world/Dust.js';
import { Controls } from './Controls.js';
import { FollowCamera } from './Camera.js';
import { Overlay } from './ui/Overlay.js';
import { Leaderboard } from './ui/Leaderboard.js';
import { MapView } from './ui/MapView.js';
import { Engines } from './audio/Engines.js';
import { RingRun, fmtTime } from './world/RingRun.js';

const HOVER_TO_OPEN = 12; // metres above a pad at which the "open" prompt appears

// ---------------------------------------------------------------- renderer / scene
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const SKY = '#9ddcff';
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 220, 560);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 1200);

const hemi = new THREE.HemisphereLight('#dff4ff', '#6e8b4a', 1.4);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 260;
const S = 60;
sun.shadow.camera.left = -S; sun.shadow.camera.right = S; sun.shadow.camera.top = S; sun.shadow.camera.bottom = -S;
sun.shadow.bias = -0.0008;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);

// ---------------------------------------------------------------- physics
const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -18, 0) });
world.broadphase = new CANNON.SAPBroadphase(world);
world.allowSleep = true;
world.defaultContactMaterial.friction = 0.4;
world.defaultContactMaterial.restitution = 0.05;

// ---------------------------------------------------------------- world
const flatSpots = [];
for (const p of projects) {
  const pad = padPositionFor(p);
  const site = { x: p.position[0], z: p.position[1], radius: 15 };
  const padSpot = { x: pad.x, z: pad.z, radius: PAD_RADIUS + 4, pairWith: site };
  flatSpots.push(site, padSpot);
}
flatSpots.push({ x: 0, z: 0, radius: 14, height: 1.6 }); // spawn plateau
const AIRBASE_SPOTS = airbaseFlatSpots();                     // the VTANG hangar + runway in the east corner
flatSpots.push(...AIRBASE_SPOTS);

const MAP = 520; // 4× the original area
const LAKES = [{ x: -140, z: 50, radius: 40, depth: 4 }, { x: 70, z: 20, radius: 18, depth: 2.5 }, { x: 150, z: 30, radius: 22, depth: 3 }]; // third lake moved east to make room for the runway
const terrain = new Terrain({
  size: MAP,
  segments: 320,
  flatSpots,
  lakes: LAKES,
});
scene.add(terrain.mesh, terrain.water);
world.addBody(terrain.body);

const landmarks = new Landmarks(projects, terrain, world, scene, camera);
// Roads: a ring road through the landmark pads in order around the map, plus a spur from spawn to the nearest pad
const padStops = landmarks.items.map((it) => ({ x: it.pad.x, z: it.pad.z })).sort((a, b) => Math.atan2(a.z, a.x) - Math.atan2(b.z, b.x));
const nearestPad = padStops.reduce((best, p) => (Math.hypot(p.x, p.z) < Math.hypot(best.x, best.z) ? p : best));
const roads = new Roads(terrain, scene, [
  { stops: padStops, closed: true },
  { stops: [{ x: 0, z: 0 }, nearestPad], closed: false },
]);
const playground = projects.find((p) => p.id === 'playground');
// Keep trees well clear of landmarks and pads, plus an extra clearing on the camera side (+x,+z)
// so nothing stands between the camera and what you're flying toward.
const CAM = Math.SQRT1_2;
const avoid = [...airbaseAvoid()];
for (const s of flatSpots) {
  if (AIRBASE_SPOTS.includes(s)) continue;
  avoid.push({ x: s.x, z: s.z, radius: s.radius + 9 });
  avoid.push({ x: s.x + CAM * 16, z: s.z + CAM * 16, radius: s.radius + 6 });
}
// The dock on the big lake, with the submarine moored at its end (built before the props so trees keep clear)
const dock = new Dock(terrain, world, scene, LAKES[0], { toward: { x: 0, z: 0 } });
avoid.push({ x: dock.center.x, z: dock.center.z, radius: 16 });
const sub = new Submarine();
sub.place(dock.moor, dock.moorYaw);
scene.add(sub.group);
const underwater = new Underwater(sub, camera);
// The air base: hangar, apron and runway, with the jet parked inside
const airbase = new Airbase(terrain, world, scene);
const jet = new Jet(terrain, { onRunway: (x, z) => airbase.onRunway(x, z) });
jet.place(airbase.park.x, airbase.park.z, airbase.park.yaw);
scene.add(jet.group);
const props = new Props(terrain, world, scene, {
  avoid,
  roads,
  crateCenter: playground ? { x: playground.position[0], z: playground.position[1] } : null,
});

// Peak name labels
const peakLabels = terrain.peaks.filter((p) => p.label).map((p) => {
  const el = document.createElement('div');
  el.className = 'label peak';
  el.textContent = p.name;
  document.getElementById('labels').appendChild(el);
  return { el, pos: new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z) + 4, p.z) };
});
const _pv = new THREE.Vector3();

const spawn = new THREE.Vector3(0, terrain.heightAt(0, 0) + 8, 0);
const heli = new Helicopter(world, scene, terrain, { spawn });
const padColliders = landmarks.items.map((it) => ({ x: it.pad.x, z: it.pad.z, radius: PAD_RADIUS, top: it.padTop }));
padColliders.push(airbase.pad); // the air base helipad
heli.setPads(padColliders);
const pilot = new Pilot(world, scene, terrain);
pilot.setPads(padColliders);
pilot.setPlatforms([dock.platform]);
// The Projects office: the first landmark with a door and a gallery gets an interior you can walk into
const office = landmarks.items.find((it) => it.door && it.project.gallery?.length) || null;
const gallery = office ? new Gallery(office.project) : null;
window.__gallery = gallery;
const dust = new Dust(scene);
const ringRun = new RingRun(scene, terrain, {
  obstacles: props.trees,                                             // rings lift themselves clear of the canopy
  arrowReach: () => followCam.baseDistance * followCam.zoom * 0.3,    // guide arrow's "screen edge" distance tracks the zoom
  camera,                                                             // …and is clamped to the actual viewport (phones)
});
window.__heli = heli;
window.__camera = camera;
window.__pilot = pilot;
window.__sub = sub;
window.__underwater = underwater;
window.__dock = dock;
window.__jet = jet;
const balloons = new BalloonBurst(scene, terrain);
window.__balloons = balloons;
window.__airbase = airbase;
window.__ringRun = ringRun; // handy for poking at tuning from the console

// ---------------------------------------------------------------- input / camera / ui
const controls = new Controls();
const followCam = new FollowCamera(camera, canvas);
followCam.snapTo(heli.position);

const hud = {
  speed: document.getElementById('speed-val'),
  alt: document.getElementById('alt-val'),
  rotor: document.getElementById('rotor'),
  rr: document.getElementById('ringrun'),
  rrChevron: document.getElementById('rr-chevron'),
  rrCount: document.getElementById('rr-count'),
  rrTime: document.getElementById('rr-time'),
  rrHint: document.getElementById('rr-hint'),
  rotorFill: document.getElementById('rotor-fill'),
  prompt: document.getElementById('prompt'),
  promptText: document.getElementById('prompt-text'),
  prompt2: document.getElementById('prompt2'),
  prompt2Text: document.getElementById('prompt2-text'),
  touchSecondary: document.getElementById('touch-secondary'),
  altUnit: document.getElementById('alt-unit'),
  challenge: document.getElementById('challenge'),
  trophy: document.getElementById('trophy-btn'),
  pearlhunt: document.getElementById('pearlhunt'),
  bb: document.getElementById('balloonburst'),
  bbIdle: document.getElementById('bb-idle'),
  bbLive: document.getElementById('bb-live'),
  bbDone: document.getElementById('bb-done'),
  bbChevron: document.getElementById('bb-chevron'),
  bbCount: document.getElementById('bb-count'),
  bbTime: document.getElementById('bb-time'),
  bbHint: document.getElementById('bb-hint'),
  bbResult: document.getElementById('bb-result'),
  bbSummary: document.getElementById('bb-summary'),
  pearlsVal: document.getElementById('pearls-val'),
  pearlHint: document.getElementById('pearl-hint'),
  pearlArrow: document.getElementById('pearl-arrow'),
  labels: document.getElementById('labels'),
  dive: document.getElementById('dive'),
  toast: document.getElementById('toast'),
  touchAction: document.getElementById('touch-action'),
};
let toastTimer = 0;
function toast(msg, seconds = 2.5) {
  hud.toast.textContent = msg;
  hud.toast.classList.remove('hidden');
  toastTimer = seconds;
}

let paused = true;
const overlay = new Overlay({
  onOpen: () => { paused = true; controls.setEnabled(false); },
  onClose: () => { paused = false; controls.setEnabled(true); },
});

// Ring Run leaderboard: opened from the HUD link, or automatically after a finished run
let pausedBeforeBoard = false;
const board = new Leaderboard({
  onOpen: () => { pausedBeforeBoard = paused; paused = true; controls.setEnabled(false); },
  onClose: () => { paused = pausedBeforeBoard; controls.setEnabled(!paused); },
});
document.getElementById('rr-board').addEventListener('click', () => { if (!overlay.isOpen) board.show(); });

// ---------------------------------------------------------------- map
let pausedBeforeMap = false;
const mapView = new MapView({
  onOpen: () => { pausedBeforeMap = paused; paused = true; controls.setEnabled(false); },
  onClose: () => { paused = pausedBeforeMap; controls.setEnabled(!paused); },
  onTravel: (x, z, marker) => travelTo(x, z, marker),
});
function overworldZone() {
  const markers = [];
  for (const it of landmarks.items) {
    markers.push({ x: it.project.position[0], z: it.project.position[1], kind: 'project', label: it.project.title, color: it.project.color, dim: false, travel: { x: it.pad.x, z: it.pad.z }, title: `Travel to ${it.project.title}` });
  }
  markers.push({ x: dock.end.x, z: dock.end.z, kind: 'dock', label: 'Submarine dock', travel: { x: dock.center.x - Math.sin(dock.yaw) * 6, z: dock.center.z - Math.cos(dock.yaw) * 6 } });
  markers.push({ x: 0, z: 0, kind: 'spawn', label: 'Spawn' });
  // on foot you land inside next to the jet; in the helicopter you go to the base helipad
  markers.push({ x: AIRBASE.hangar.x - 10, z: AIRBASE.hangar.z, kind: 'hangar', label: 'VTANG hangar', travel: { x: airbase.boardSpot.x, z: airbase.boardSpot.z }, heliTravel: { x: airbase.pad.x, z: airbase.pad.z } });
  for (const pk of terrain.peaks) if (pk.label) markers.push({ x: pk.x, z: pk.z, kind: 'peak', label: pk.name });
  const r0 = ringRun.rings[0].mesh.position;
  markers.push({ x: r0.x, z: r0.z, kind: 'ring', label: 'Ring Run start' });
  const who = mode === 'heli' ? heli : mode === 'jet' ? jet : pilot;
  return {
    id: 'overworld', title: 'The map', subtitle: 'Overworld', half: terrain.half, allowFreeTravel: true,
    heightAt: (x, z) => terrain.heightAt(x, z), colorFor: (h, s, x, z) => terrain.colorFor(h, s, x, z), paths: roads.paths, markers,
    strips: [{ x1: AIRBASE.runway.x1, z1: AIRBASE.runway.z, x2: AIRBASE.runway.x2, z2: AIRBASE.runway.z, width: AIRBASE.runway.width, color: '#3d4046' }],
    player: { x: who.position.x, z: who.position.z, yaw: who.yaw, kind: mode === 'heli' ? 'heli' : mode === 'jet' ? 'jet' : 'foot' },
  };
}
function reefZone() {
  const reef = underwater.reef;
  const markers = reef.pois.map((p) => ({ ...p, title: p.label, label: p.kind === 'arch' || p.kind === 'wreck' ? p.label : '' }));
  reef.pearls.forEach((p) => markers.push({ x: p.group.position.x, z: p.group.position.z, kind: 'pearl', dim: p.found, title: p.found ? 'Pearl (found)' : 'Pearl', label: '' }));
  return {
    id: 'reef', title: 'The reef', subtitle: 'Underwater', half: reef.half * 0.86, allowFreeTravel: true,
    heightAt: (x, z) => reef.heightAt(x, z), colorFor: (h, s, x, z) => reef.colorFor(h, s, x, z), markers,
    player: { x: sub.position.x, z: sub.position.z, yaw: sub.yaw, kind: 'sub' },
  };
}
function openMap() {
  if (overlay.isOpen || board.isOpen) return;
  if (gallery?.active) { toast('No map indoors · the doors are at the front of the room', 2.5); return; }
  if (mode === 'exiting' || mode === 'boarding' || mode === 'subboarding' || mode === 'subexiting' || mode === 'diving' || mode === 'surfacing' || mode === 'jetboarding' || mode === 'jetexiting') return;
  mapView.toggle(() => (underwater.active ? reefZone() : overworldZone()));
}
document.getElementById('map-btn').addEventListener('click', openMap);
// paint both maps during idle time after start so the first open is instant
const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1500));
idle(() => mapView.prerender(overworldZone()));
idle(() => mapView.prerender(reefZone()));
controls.onMap = openMap;
// the E / F prompt pills double as buttons for mouse players
hud.prompt.addEventListener('click', () => controls.onAction?.());
document.getElementById('prompt2').addEventListener('click', () => controls.onSecondary?.());
controls.onDoubleTap = (dir) => { if (mode === 'jet' && !paused && jet.startRoll(dir)) balloons.noteRoll(elapsed); };
// Balloon Burst controls (the balloons only exist once you start the game from the jet)
document.getElementById('bb-start').addEventListener('click', () => { if (mode === 'jet') { balloons.start(); toast(`${balloons.total} balloons are up · pop them all!`, 3); } });
document.getElementById('bb-quit').addEventListener('click', () => cancelBalloons('you gave up'));
document.getElementById('bb-again').addEventListener('click', () => { if (mode === 'jet') balloons.start(); });
document.getElementById('bb-board').addEventListener('click', () => { if (!overlay.isOpen) board.show('balloons'); });
function cancelBalloons(why) {
  if (balloons.state === 'idle') return;
  const wasRunning = balloons.state === 'running';
  balloons.abort();
  if (wasRunning && why) toast(`Balloon Burst cancelled · ${why}`, 2.5);
}
window.__mapView = mapView; window.__zones = { over: overworldZone, reef: reefZone };
/** Teleport whoever the player currently is to (x, z). */
function travelTo(x, z, marker) {
  if (underwater.active) {
    if (mode !== 'sub') return;
    const floor = underwater.reef.heightAt(x, z);
    sub.place(new THREE.Vector3(x, Math.min(-4, floor + 4.5), z), sub.yaw); // low enough to scoop a pearl you aimed at
    followCam.snapTo(sub.position);
  } else if (mode === 'jet') {
    jet.place(x, z, jet.yaw, { airborne: true, altitude: 45, speed: Math.max(jet.speed, jet.tuning.cruise) });
    followCam.snapTo(jet.position);
  } else if (mode === 'heli') {
    // the helicopter prefers a helipad: a marker can name one, and a free tap near a pad snaps to it
    if (marker?.heliTravel) { x = marker.heliTravel.x; z = marker.heliTravel.z; }
    else {
      let best = null, bd = 40;
      for (const pd of padColliders) { const d = Math.hypot(pd.x - x, pd.z - z); if (d < bd) { bd = d; best = pd; } }
      if (best) { x = best.x; z = best.z; }
    }
    heli.reset(new THREE.Vector3(x, Math.max(terrain.heightAt(x, z), terrain.waterLevel) + 10, z), heli.yaw);
    followCam.snapTo(heli.position);
  } else if (mode === 'foot') {
    if (terrain.isWater(x, z) && !marker) { toast("Can't walk there — that's water", 2.5); return; }
    pilot.teleport(new THREE.Vector3(x, pilot.groundAt(x, z), z));
    followCam.snapTo(pilot.position);
  } else if (mode === 'subdocked') { toast('Dive first, or climb out, to travel', 2.5); return; }
  else return;
  hud.toast.classList.add('hidden');
  if (marker?.label) toast(marker.label, 1.8);
  cancelRingRun('you used the map');
  if (mode === 'jet') cancelBalloons('you used the map');
}
// Challenge panel: closed by default; the trophy toggles it, and it pops open on its own when a run starts or you dive
let challengeOpen = false;
function setChallenge(open) {
  challengeOpen = open;
  hud.challenge.classList.toggle('hidden', !open);
  hud.trophy.setAttribute('aria-expanded', String(open));
  hud.trophy.classList.toggle('open', open);
}
hud.trophy.addEventListener('click', () => setChallenge(!challengeOpen));

let activeProject = null;
controls.onAction = () => {
  if (overlay.isOpen || board.isOpen || paused) return;
  if (mode === 'subdocked') { startDive(); return; }
  if (activeProject && (activeProject.url || activeProject.embed)) {
    landmarks.markVisited(activeProject.id);
    if (gallery?.active && office) landmarks.markVisited(office.project.id); // opening a painting counts as visiting the building
    overlay.open(activeProject);
  } else if (activeProject) {
    toast(activeProject.description || 'Nothing to open here.');
  }
};
// ---------------------------------------------------------------- on foot
// mode: 'heli' (flying / sitting in the cockpit) | 'exiting' | 'foot' (running around) | 'boarding'
//     | 'subboarding' | 'subdocked' (in the sub at the dock) | 'diving' | 'sub' (in the cave) | 'surfacing' | 'subexiting'
//     | 'entering' | 'inside' (on foot in the Projects gallery) | 'leaving'
let mode = 'heli';
const walking = () => mode === 'foot' || mode === 'inside'; // the pilot is under player control
const SUB_CAM_SCALE = 0.8;
const SUB_BOARD_RANGE = 4.5;
let anim = null;                 // hop animation between cockpit and ground: { t, duration, from, to, arc, yaw, onDone }
const FOOT_CAM_SCALE = 0.45;     // camera comes in closer when you're on foot
const BOARD_RANGE = 5;           // metres from the helicopter at which you can climb back in
const NO_INPUT = {};
const _seat = new THREE.Vector3();
const _step = new THREE.Vector3();

/** World position of the pilot's seat and of the spot on the ground just outside the door (right-hand side). */
function cockpitPoints() {
  const rx = Math.cos(heli.yaw), rz = -Math.sin(heli.yaw);   // helicopter's local +x in world space
  const fx = Math.sin(heli.yaw), fz = Math.cos(heli.yaw);    // nose direction
  const hp = heli.position;
  _seat.set(hp.x + rx * 0.5 + fx * 0.6, hp.y - 1.1, hp.z + rz * 0.5 + fz * 0.6);
  const gx = hp.x + rx * 2.9 + fx * 0.6, gz = hp.z + rz * 2.9 + fz * 0.6;
  _step.set(gx, pilot.groundAt(gx, gz), gz);
  return { seat: _seat, step: _step, outYaw: Math.atan2(rx, rz) };
}
const canExit = () => mode === 'heli' && heli.landed && heli.spool < 0.05;
const canBoard = () => mode === 'foot' && Math.hypot(pilot.position.x - heli.position.x, pilot.position.z - heli.position.z) < BOARD_RANGE;
const canBoardSub = () => mode === 'foot' && Math.hypot(pilot.position.x - dock.boardSpot.x, pilot.position.z - dock.boardSpot.z) < SUB_BOARD_RANGE;
const canExitSub = () => mode === 'subdocked';
const inSub = () => mode === 'sub' || mode === 'subdocked' || mode === 'diving' || mode === 'surfacing' || mode === 'subboarding' || mode === 'subexiting';
const canBoardJet = () => mode === 'foot' && Math.hypot(pilot.position.x - jet.position.x, pilot.position.z - jet.position.z) < 7;
const canExitJet = () => mode === 'jet' && jet.stopped;
const inJet = () => mode === 'jet' || mode === 'jetboarding' || mode === 'jetexiting';
const JET_CAM_SCALE = 1.35;
const ENTER_RANGE = 3.6;
const canEnter = () => mode === 'foot' && !!office && Math.hypot(pilot.position.x - office.door.x, pilot.position.z - office.door.z) < ENTER_RANGE;
const canLeave = () => mode === 'inside' && gallery.atDoor(pilot.position);

/** A run in progress is void if you teleport or leave the helicopter. */
function cancelRingRun(why) {
  if (ringRun.state !== 'running') return;
  ringRun.reset();
  toast(`Ring Run cancelled · ${why}`, 2.5);
}
function startExit() {
  const { seat, step, outYaw } = cockpitPoints();
  cancelRingRun('you got out');
  mode = 'exiting';
  pilot.group.visible = true;
  pilot.group.position.copy(seat);
  anim = {
    t: 0, duration: 0.75, arc: 1.1, yaw: outYaw, from: seat.clone(), to: step.clone(),
    onDone: () => {
      pilot.activate(step, outYaw);
      mode = 'foot';
      followCam.targetScale = FOOT_CAM_SCALE;
      toast('On foot · WASD to run · Space to jump · F to climb back in · walk into the Projects building, or find the sub at the lake dock and the jet in the VTANG hangar', 5.5);
    },
  };
}
function startBoard() {
  const { seat } = cockpitPoints();
  pilot.deactivate();
  mode = 'boarding';
  const from = pilot.position.clone();
  anim = {
    t: 0, duration: 0.6, arc: 0.9, yaw: Math.atan2(seat.x - from.x, seat.z - from.z), from, to: seat.clone(),
    onDone: () => {
      pilot.group.visible = false;
      mode = 'heli';
      followCam.targetScale = 1;
      toast('Buckled in · hold Space to spool up and take off', 3);
    },
  };
}
// ---- submarine
function startBoardSub() {
  const hatch = sub.hatchPoint();
  pilot.deactivate();
  mode = 'subboarding';
  const from = pilot.position.clone();
  anim = {
    t: 0, duration: 0.7, arc: 1.4, yaw: Math.atan2(hatch.x - from.x, hatch.z - from.z), from, to: hatch.clone(),
    onDone: () => {
      pilot.group.visible = false;
      mode = 'subdocked';
      followCam.targetScale = SUB_CAM_SCALE;
      toast('Hatch sealed · E to dive · F to climb out', 3.5);
    },
  };
}
function startExitSub() {
  const hatch = sub.hatchPoint();
  mode = 'subexiting';
  pilot.group.visible = true;
  pilot.group.position.copy(hatch);
  const to = dock.boardSpot.clone();
  anim = {
    t: 0, duration: 0.7, arc: 1.2, yaw: Math.atan2(to.x - hatch.x, to.z - hatch.z), from: hatch.clone(), to,
    onDone: () => {
      pilot.activate(to, Math.atan2(to.x - hatch.x, to.z - hatch.z));
      mode = 'foot';
      followCam.targetScale = FOOT_CAM_SCALE;
    },
  };
}
function fade(on) { hud.dive.classList.toggle('on', on); }
function startDive() {
  mode = 'diving';
  fade(true);
  setTimeout(() => {
    scene.remove(sub.group);
    underwater.enter();
    followCam.targetScale = SUB_CAM_SCALE;
    followCam.snapTo(sub.position);
    setTimeout(() => { fade(false); mode = 'sub'; setChallenge(true); toast(`Dive! Find the ${underwater.cave.total} pearls · hold Space at the surface to come back up`, 5); }, 250);
  }, 750);
}
function startSurface() {
  mode = 'surfacing';
  fade(true);
  setTimeout(() => {
    underwater.exit();
    sub.place(dock.moor, dock.moorYaw);
    scene.add(sub.group);
    followCam.snapTo(sub.position);
    setTimeout(() => { fade(false); mode = 'subdocked'; toast('Surfaced · F to climb out · E to dive again', 3.5); }, 250);
  }, 750);
}

// ---- jet
function jetSideSpot(out = new THREE.Vector3()) {
  // on the ground beside the cockpit, left-hand side (ladder side)
  const rx = Math.cos(jet.yaw), rz = -Math.sin(jet.yaw);
  const fx = Math.sin(jet.yaw), fz = Math.cos(jet.yaw);
  const gx = jet.position.x - rx * 4.5 + fx * 3, gz = jet.position.z - rz * 4.5 + fz * 3;
  return out.set(gx, pilot.groundAt(gx, gz), gz);
}
function startBoardJet() {
  const seat = jet.seatPoint();
  pilot.deactivate();
  mode = 'jetboarding';
  const from = pilot.position.clone();
  anim = {
    t: 0, duration: 0.8, arc: 1.6, yaw: Math.atan2(seat.x - from.x, seat.z - from.z), from, to: seat.clone(),
    onDone: () => {
      pilot.group.visible = false;
      mode = 'jet';
      followCam.targetScale = JET_CAM_SCALE;
      toast('Canopy down · W throttle · A/D steer · at speed, hold Space to rotate · double-tap A/D in the air to barrel roll · F to get out when stopped', 7);
    },
  };
}
function startExitJet() {
  cancelBalloons('you got out');
  const seat = jet.seatPoint();
  mode = 'jetexiting';
  pilot.group.visible = true;
  pilot.group.position.copy(seat);
  const to = jetSideSpot();
  anim = {
    t: 0, duration: 0.8, arc: 1.2, yaw: Math.atan2(to.x - seat.x, to.z - seat.z), from: seat.clone(), to,
    onDone: () => {
      pilot.activate(to, Math.atan2(to.x - seat.x, to.z - seat.z));
      mode = 'foot';
      followCam.targetScale = FOOT_CAM_SCALE;
    },
  };
}
function crashJet() {
  cancelBalloons('you crashed');
  const p = jet.position;
  const gp = new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z) + 0.3, p.z);
  for (let i = 0; i < 40; i++) dust.emit(gp, _vel.set(0, 0, 0), 2.2);
  jet.place(airbase.park.x, airbase.park.z, airbase.park.yaw);
  followCam.snapTo(jet.position);
  toast('Crashed! Back to the hangar', 3);
}

// ---- the Projects building
window.__office = office;
window.__dbg = { get mode() { return mode; }, set mode(m) { mode = m; }, startExit, startEnter, startLeave }; // console poking
/** Through the front doors: fade out, move the pilot into the gallery's scene and physics, fade in. */
function startEnter() {
  mode = 'entering';
  fade(true);
  setTimeout(() => {
    gallery.enter(pilot);
    followCam.targetScale = FOOT_CAM_SCALE;
    followCam.snapTo(pilot.position);
    setTimeout(() => {
      fade(false);
      mode = 'inside';
      toast(`${office.project.title} · walk up to a painting and press E to open it · F at the doors to leave`, 5);
    }, 250);
  }, 750);
}
/** Back out onto the plaza, facing away from the doors. */
function startLeave() {
  mode = 'leaving';
  fade(true);
  setTimeout(() => {
    gallery.exit(pilot, scene);
    const d = office.door;
    pilot.activate(new THREE.Vector3(d.x, pilot.groundAt(d.x, d.z), d.z), office.doorYaw);
    followCam.targetScale = FOOT_CAM_SCALE;
    followCam.snapTo(pilot.position);
    setTimeout(() => { fade(false); mode = 'foot'; }, 250);
  }, 750);
}

/** Put the pilot back beside the helicopter (fell in a lake, off the map, pressed R). */
function respawnPilot(msg) {
  const { step, outYaw } = cockpitPoints();
  pilot.teleport(step);
  pilot.yaw = outYaw;
  if (msg) toast(msg, 2.5);
}
controls.onSecondary = () => {
  if (overlay.isOpen || board.isOpen || paused) return;
  if (canExit()) startExit();
  else if (canBoard()) startBoard();
  else if (canBoardSub()) startBoardSub();
  else if (canExitSub()) startExitSub();
  else if (canBoardJet()) startBoardJet();
  else if (canExitJet()) startExitJet();
  else if (canEnter()) startEnter();
  else if (canLeave()) startLeave();
};

controls.onEscape = () => { if (mapView.isOpen) mapView.close(); else if (board.isOpen) board.close(); else overlay.close(); };
controls.onReset = () => {
  if (board.isOpen) return;
  if (mode === 'foot') { respawnPilot(); hud.toast.classList.add('hidden'); return; }
  if (mode === 'inside') { pilot.teleport(gallery.spawn); pilot.yaw = Math.PI; followCam.snapTo(pilot.position); hud.toast.classList.add('hidden'); return; }
  if (mode === 'sub') { sub.place(new THREE.Vector3(0, -7, -6), 0); followCam.snapTo(sub.position); hud.toast.classList.add('hidden'); return; }
  if (mode === 'jet') { jet.place(airbase.park.x, airbase.park.z, airbase.park.yaw); followCam.snapTo(jet.position); hud.toast.classList.add('hidden'); return; }
  if (mode !== 'heli') return;
  const p = heli.position;
  const onMap = Math.abs(p.x) < terrain.half && Math.abs(p.z) < terrain.half && p.y > -20;
  if (onMap) heli.reset(new THREE.Vector3(p.x, terrain.heightAt(p.x, p.z) + 8, p.z), heli.yaw);
  else heli.reset(spawn, 0);
  hud.toast.classList.add('hidden');
};

// Engine sounds (procedural); the audio context needs a user gesture, so it starts with the game
const engines = new Engines();
const soundBtn = document.getElementById('sound-btn');
const syncSoundBtn = () => { soundBtn.textContent = engines.enabled ? '🔊' : '🔇'; soundBtn.title = engines.enabled ? 'Mute' : 'Unmute'; };
syncSoundBtn();
soundBtn.addEventListener('click', () => { engines.init(); engines.setEnabled(!engines.enabled); syncSoundBtn(); });
window.addEventListener('keydown', () => engines.init(), { once: true });
window.addEventListener('pointerdown', () => engines.init(), { once: true });

// Start screen
const startEl = document.getElementById('start');
function start() {
  engines.init();
  startEl.classList.add('fade');
  setTimeout(() => startEl.classList.add('hidden'), 500);
  paused = false;
}
document.getElementById('start-btn').addEventListener('click', start);
window.addEventListener('keydown', (e) => { if (!startEl.classList.contains('hidden') && (e.code === 'Space' || e.code === 'Enter')) start(); });

// Deep link: #project=id → fly to its pad and open it
const hashId = new URLSearchParams(location.hash.slice(1)).get('project');
if (hashId) {
  const it = landmarks.get(hashId);
  const hung = office?.project.gallery.find((g) => g.id === hashId); // a painting inside the office
  const at = it || (hung ? office : null);
  if (at) {
    heli.reset(new THREE.Vector3(at.pad.x, at.pad.y + 6, at.pad.z), at.pad.yaw);
    followCam.snapTo(heli.position);
    start();
    overlay.open(it ? it.project : hung);
  }
}

// ---------------------------------------------------------------- debug panel (?debug)
if (new URLSearchParams(location.search).has('debug')) {
  import('lil-gui').then(({ default: GUI }) => {
    const gui = new GUI({ title: 'Helicopter tuning' });
    const t = heli.tuning;
    const j = gui.addFolder('Jet');
    const jt = jet.tuning;
    for (const [k, lo, hi, st] of [['taxiAccel', 2, 30, 0.1], ['rollDrag', 0.5, 15, 0.1], ['brake', 0, 20, 0.5], ['airAccel', 2, 40, 0.5], ['maxSpeed', 30, 150, 1], ['cruise', 20, 100, 1], ['takeoffSpeed', 10, 60, 1], ['stallSpeed', 5, 50, 1], ['turnRate', 0.3, 3, 0.05], ['maxPitch', 0.2, 1.2, 0.02], ['maxBank', 0, 1.5, 0.05], ['maxAltitude', 40, 300, 5], ['landSink', 2, 20, 0.5]]) j.add(jt, k, lo, hi, st);
    const f = gui.addFolder('Flight');
    f.add(t, 'forwardAccel', 5, 80, 1);
    f.add(t, 'backwardAccel', 5, 60, 1);
    f.add(t, 'maxSpeed', 10, 80, 1);
    f.add(t, 'climbAccel', 2, 40, 0.5);
    f.add(t, 'descendAccel', 2, 40, 0.5);
    f.add(t, 'maxClimbRate', 2, 30, 0.5);
    f.add(t, 'yawSpeed', 0.5, 5, 0.05);
    f.add(t, 'inputEase', 1, 15, 0.1);
    f.add(t, 'drag', 0.1, 3, 0.05);
    f.add(t, 'altitudeHold', 0.5, 12, 0.1);
    f.add(t, 'minAltitude', 1, 10, 0.5);
    f.add(t, 'maxAltitude', 20, 150, 1);
    const pf = gui.addFolder('Pilot (on foot)');
    const pt = pilot.tuning;
    pf.add(pt, 'runSpeed', 2, 20, 0.5);
    pf.add(pt, 'accel', 5, 120, 1);
    pf.add(pt, 'jumpSpeed', 2, 14, 0.25);
    pf.add(pt, 'turnSpeed', 2, 30, 0.5);
    pf.add(pt, 'stride', 0.5, 5, 0.1);
    const sf = gui.addFolder('Submarine');
    const st = sub.tuning;
    sf.add(st, 'forwardAccel', 2, 30, 0.5);
    sf.add(st, 'maxSpeed', 2, 30, 0.5);
    sf.add(st, 'vertAccel', 1, 20, 0.5);
    sf.add(st, 'maxVert', 1, 12, 0.5);
    sf.add(st, 'yawSpeed', 0.3, 4, 0.05);
    sf.add(st, 'drag', 0.2, 4, 0.05);
    sf.add(st, 'radius', 1, 5, 0.1).name('hull radius');
    sf.add(underwater.scene.fog, 'density', 0.005, 0.06, 0.001).name('fog density');
    sf.add(underwater.tuning, 'bubbleRate', 0, 60, 1);
    const l = gui.addFolder('Landing');
    l.add(t, 'spoolUp', 0.5, 6, 0.1).name('spool-up rate');
    l.add(t, 'spoolDown', 0.3, 4, 0.1).name('wind-down rate');
    l.add(t, 'landingRate', 1, 10, 0.5);
    l.add(t, 'maxLandSlope', 0.1, 1.2, 0.05).name('max landing slope');
    const v = gui.addFolder('Visual tilt');
    v.add(t, 'pitchPerSpeed', 0, 0.04, 0.001);
    v.add(t, 'maxPitch', 0, 1, 0.01);
    v.add(t, 'maxRoll', 0, 1, 0.01);
    const c = gui.addFolder('Camera');
    c.add(followCam, 'baseDistance', 15, 100, 1);
    c.add(followCam, 'zoom', 0.5, 2.6, 0.05);
    c.add(followCam, 'smooth', 0.5, 12, 0.1);
  });
}

// ---------------------------------------------------------------- loop
const FIXED = 1 / 60;
let accumulator = 0;
// Mouse steering: head for the spot on the ground under the cursor.
// The cursor is cast onto a horizontal plane at the player's height, so the vehicle really does go
// where you point (a flat screen-space angle would be skewed by the camera's tilt).
const _mRay = new THREE.Raycaster(), _mNdc = new THREE.Vector2(), _mHit = new THREE.Vector3(), _mScr = new THREE.Vector3();
const _mPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const MOUSE_DEAD = 34; // px around the player where the cursor does nothing
function aimWithMouse() {
  const m = controls.mouse;
  if (!m?.steer) return;
  const p = inSub() ? sub.position : inJet() ? jet.position : mode !== 'heli' ? pilot.position : heli.position;
  const w = window.innerWidth, h = window.innerHeight;
  _mScr.copy(p).project(camera);
  const dx = m.x - (_mScr.x + 1) * 0.5 * w, dy = m.y - (1 - _mScr.y) * 0.5 * h;
  const reach = Math.min(w, h) * 0.2; // full push once the cursor is this far from the player
  const mag = THREE.MathUtils.clamp((Math.hypot(dx, dy) - MOUSE_DEAD) / (reach - MOUSE_DEAD), 0, 1);
  if (mag <= 0) { controls.setMouseAxes(0, 0); return; }
  let wx, wz;
  _mNdc.set((m.x / w) * 2 - 1, -(m.y / h) * 2 + 1);
  _mRay.setFromCamera(_mNdc, camera);
  _mPlane.constant = -p.y;
  if (_mRay.ray.intersectPlane(_mPlane, _mHit)) { wx = _mHit.x - p.x; wz = _mHit.z - p.z; }
  else { wx = dx + dy; wz = -dx + dy; } // cursor above the horizon: fall back to the screen direction
  const len = Math.hypot(wx, wz) || 1;
  wx /= len; wz /= len;
  // world direction -> the joystick's screen-relative axes (inverse of the mapping in stick.js)
  controls.setMouseAxes((wx - wz) * Math.SQRT1_2 * mag, (-wx - wz) * Math.SQRT1_2 * mag);
}

let last = performance.now();
let elapsed = 0;
const _vel = new THREE.Vector3();

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  elapsed += dt;

  if (!paused) {
    aimWithMouse();
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED && steps < 4) {
      heli.drive(mode === 'heli' ? controls.state : NO_INPUT, FIXED); // parked heli just keeps its rotors stopped
      if (walking()) pilot.drive(controls.state, FIXED);
      if (mode === 'jet') jet.drive(controls.state, FIXED);
      if (mode === 'sub') underwater.step(controls.state, FIXED);
      world.step(FIXED);
      if (gallery?.active) gallery.world.step(FIXED); // the room has its own little physics world
      accumulator -= FIXED;
      steps++;
    }
    heli.sync(dt);
    pilot.sync(dt);
    jet.sync(dt);
    let jev;
    while ((jev = jet.takeEvent())) {
      if (jev === 'crash') crashJet();
      else if (jev === 'takeoff') toast('Airborne · Space/Shift pitch · W/S throttle', 3);
      else if (jev === 'landed') toast('Touchdown · S to brake · F to get out once stopped', 3);
      else if (jev === 'roll') toast('Barrel roll!', 1.2);
    }

    // hop out of / into the cockpit
    if (anim) {
      anim.t += dt;
      const u = Math.min(1, anim.t / anim.duration);
      const e = u * u * (3 - 2 * u);
      pilot.group.position.lerpVectors(anim.from, anim.to, e);
      pilot.group.position.y += Math.sin(u * Math.PI) * anim.arc;
      pilot.group.rotation.y = anim.yaw;
      pilot.animate(dt, 0.4, u < 0.1 || u > 0.9);
      if (u >= 1) { const done = anim.onDone; anim = null; done(); }
    }
    if (underwater.active) {
      let uev;
      while ((uev = underwater.takeEvent())) {
        if (uev === 'pearl') toast(`Pearl ${underwater.cave.found} of ${underwater.cave.total}`, 2);
        else if (uev === 'allpearls') toast('All pearls found! Hold Space at the surface to come back up', 5);
        else if (uev === 'surface' && mode === 'sub') startSurface();
      }
    }
    if (mode === 'foot') {
      const fp = pilot.position;
      if (fp.y < -30 || Math.abs(fp.x) > terrain.half || Math.abs(fp.z) > terrain.half) respawnPilot('Back to the helicopter');
      else if (fp.y < terrain.waterLevel - 1.2) respawnPilot('Splash! Back to the helicopter');
    }

    // rotor wash kicks up dust when flying low (scaled by how fast the rotors are spinning)
    if (heli.altitude < 8 && heli.spool > 0.3 && Math.random() < 0.5 * heli.spool) {
      _vel.copy(heli.body.velocity);
      const gp = heli.groundPoint();
      const a = Math.random() * Math.PI * 2, r = 2 + Math.random() * 3;
      gp.x += Math.cos(a) * r; gp.z += Math.sin(a) * r;
      dust.emit(gp, _vel, 0.9 * (1 - heli.altitude / 8) * heli.spool);
    }
    // ring run
    // balloon burst (jet mini-game)
    if (balloons.state !== 'idle' || balloons.bursts.length) {
      let bev;
      while ((bev = balloons.update(jet.position, dt, elapsed))) {
        if (bev === 'start') toast('Clock running · pop them all', 1.5);
        else if (bev === 'pop') engines.pop?.();
        else if (bev === 'combo') { engines.pop?.(balloons.combo); toast(`×${balloons.combo} combo · −1 s`, 1.0); }
        else if (bev === 'style') toast('Style! −2 s', 1.2);
        else if (bev === 'finish') {
          const t = balloons.lastResult;
          toast(`All popped · ${fmtTime(t)} (−${balloons.bonus}s bonus)`, 4);
          setTimeout(() => { if (!overlay.isOpen && !board.isOpen) board.promptEntry(t * 1000, 'balloons'); }, 900);
        }
      }
    }
    const rr = ringRun.update(heli.position, dt, elapsed);
    if (rr === 'start') { toast('Go! Follow the glowing rings', 2.5); setChallenge(true); }
    else if (rr === 'ring') toast(`Ring ${ringRun.next} of ${ringRun.total}`, 1.2);
    else if (rr === 'finish' || rr === 'record') {
      toast(rr === 'record' ? `New best time · ${fmtTime(ringRun.lastResult)}!` : `Course complete · ${fmtTime(ringRun.lastResult)}`, 4);
      const finished = ringRun.lastResult;
      setTimeout(() => { if (!overlay.isOpen && !board.isOpen) board.promptEntry(finished * 1000); }, 900);
    }

    const ev = heli.takeEvent();
    if (ev === 'landed') toast('Landed · hold Space to take off · F to get out once the rotors stop', 4);
    if (ev === 'tookoff') hud.toast.classList.add('hidden');
    if (heli.position.y < -30 && mode === 'heli') controls.onReset();
  }
  props.update(dt);
  dust.update(dt);

  // whoever the player currently is: the helicopter, the pilot on foot, or the submarine
  const onFoot = mode !== 'heli';
  const subMode = inSub();
  const jetMode = inJet();
  const player = subMode ? sub.position : jetMode ? jet.position : onFoot ? pilot.position : heli.position;
  if (mode === 'sub') _vel.copy(sub.velocity);
  else if (mode === 'jet') _vel.set(Math.sin(jet.yaw) * jet.speed, jet.vy, Math.cos(jet.yaw) * jet.speed);
  else if (walking()) _vel.copy(pilot.body.velocity); else if (onFoot) _vel.set(0, 0, 0); else _vel.copy(heli.body.velocity);
  const indoors = !!gallery?.active;
  airbase.update(dt, elapsed, underwater.active || indoors ? null : player);
  const focusItem = activeProject && !indoors ? landmarks.get(activeProject.id) : null;
  followCam.update(player, _vel, dt, indoors ? gallery.focus : focusItem ? focusItem.group.position : null);
  if (indoors) gallery.update(dt, elapsed);

  // the moored sub bobs gently; the underwater level animates itself
  if (!underwater.active) {
    sub.group.position.y = dock.moor.y + Math.sin(elapsed * 1.1) * 0.08;
    sub.tilt.rotation.z = Math.sin(elapsed * 0.9) * 0.02;
    sub.tilt.rotation.x = Math.sin(elapsed * 0.7 + 1) * 0.015;
    sub.prop.rotation.z += dt * 0.5;
  } else underwater.update(dt, elapsed);

  // sun + shadow frustum follow the player
  sun.position.set(player.x + 50, player.y + 80, player.z + 25);
  sun.target.position.copy(player);

  // pads / labels (hidden while underwater or indoors: they're positioned by the overworld camera)
  hud.labels.classList.toggle('hidden', underwater.active || indoors);
  activeProject = underwater.active ? null : indoors ? gallery.nearest(pilot.position) : landmarks.update(player, dt, elapsed, HOVER_TO_OPEN);
  for (const pl of peakLabels) {
    _pv.copy(pl.pos).project(camera);
    const on = _pv.z < 1 && Math.abs(_pv.x) < 1.05 && Math.abs(_pv.y) < 1.05;
    pl.el.style.opacity = on ? 0.8 : 0;
    if (on) { pl.el.style.left = `${(_pv.x * 0.5 + 0.5) * window.innerWidth}px`; pl.el.style.top = `${(-_pv.y * 0.5 + 0.5) * window.innerHeight}px`; }
  }
  const canDive = mode === 'subdocked';
  const canOpen = (!!activeProject || canDive) && !overlay.isOpen && !paused;
  hud.prompt.classList.toggle('hidden', !canOpen);
  hud.touchAction.classList.toggle('hidden', !canOpen);
  if (canDive) {
    hud.promptText.textContent = 'Dive';
    hud.touchAction.textContent = 'DIVE';
  } else if (canOpen) {
    hud.promptText.textContent = activeProject.url ? `Open ${activeProject.title}` : activeProject.title;
    hud.touchAction.textContent = activeProject.url ? 'OPEN' : 'INFO';
  }

  // get out / climb back in prompt (sits above the project prompt when both show)
  const exit = canExit(), boardHeli = canBoard(), boardSub = canBoardSub(), exitSub = canExitSub(), boardJet = canBoardJet(), exitJet = canExitJet();
  const enter = canEnter(), leave = canLeave();
  const showSecondary = (exit || boardHeli || boardSub || exitSub || boardJet || exitJet || enter || leave) && !overlay.isOpen && !paused;
  hud.prompt2.classList.toggle('hidden', !showSecondary);
  hud.touchSecondary.classList.toggle('hidden', !showSecondary);
  hud.prompt2.classList.toggle('solo', !canOpen);
  hud.touchSecondary.classList.toggle('solo', !canOpen);
  if (showSecondary) {
    hud.prompt2Text.textContent = exit ? 'Get out' : boardHeli ? 'Climb back in' : boardSub ? 'Board the submarine' : boardJet ? 'Climb into the jet' : exitJet ? 'Climb out' : enter ? 'Go inside' : leave ? 'Leave the building' : 'Climb out';
    hud.touchSecondary.textContent = exit ? 'GET OUT' : boardHeli ? 'BOARD' : boardSub ? 'BOARD SUB' : boardJet ? 'BOARD JET' : enter ? 'GO IN' : leave ? 'LEAVE' : 'CLIMB OUT';
  }

  hud.speed.textContent = Math.round(mode === 'sub' ? sub.speedKmh : mode === 'jet' ? jet.speedKmh : walking() ? pilot.speedKmh : onFoot ? 0 : heli.speedKmh);
  hud.alt.textContent = Math.max(0, Math.round(underwater.active ? underwater.depth : mode === 'jet' ? jet.altitude : onFoot ? 0 : heli.altitude));
  hud.altUnit.textContent = underwater.active ? 'm deep' : 'm alt';
  hud.pearlhunt.classList.toggle('hidden', !underwater.active);
  if (underwater.active) {
    hud.pearlsVal.textContent = `${underwater.cave.found}/${underwater.cave.total}`;
    const np = underwater.cave.nearestPearl(sub.position);
    hud.pearlHint.textContent = np ? `nearest ${Math.round(np.distance)} m` : 'all found';
    if (np) {
      const dx = Math.sin(np.angle), dz = Math.cos(np.angle);
      const sx = (dx - dz) / Math.SQRT2, sy = (-dx - dz) / Math.SQRT2;
      hud.pearlArrow.style.transform = `rotate(${(Math.atan2(sx, sy) * 180) / Math.PI - 90}deg)`;
    }
    hud.pearlArrow.classList.toggle('hidden', !np);
  }
  hud.rr.classList.toggle('hidden', underwater.active || jetMode);
  hud.bb.classList.toggle('hidden', !jetMode);
  if (jetMode) {
    hud.bbIdle.classList.toggle('hidden', balloons.state !== 'idle');
    hud.bbLive.classList.toggle('hidden', balloons.state !== 'running');
    hud.bbDone.classList.toggle('hidden', balloons.state !== 'done');
    if (balloons.state === 'running') {
      hud.bbCount.textContent = `${balloons.popped}/${balloons.total}`;
      hud.bbTime.textContent = fmtTime(balloons.time);
      const nb = balloons.nearest(jet.position);
      if (nb) {
        const dx = Math.sin(nb.angle), dz = Math.cos(nb.angle);
        const sx = (dx - dz) / Math.SQRT2, sy = (-dx - dz) / Math.SQRT2;
        hud.bbChevron.style.transform = `rotate(${(Math.atan2(sx, sy) * 180) / Math.PI - 90}deg)`;
        hud.bbHint.textContent = `${balloons.started ? '' : 'Clock starts on the first pop · '}nearest ${Math.round(nb.distance)} m ${nb.altitude > 6 ? '↑' : nb.altitude < -6 ? '↓' : '→'}${balloons.combo > 1 ? ` · ×${balloons.combo}` : ''}`;
      }
    } else if (balloons.state === 'done') {
      hud.bbResult.textContent = fmtTime(balloons.lastResult);
      hud.bbSummary.textContent = `best combo ×${balloons.bestCombo} · ${balloons.styleRolls} style roll${balloons.styleRolls === 1 ? '' : 's'} · −${balloons.bonus}s`;
    }
  }
  // the trophy pulses while a run is live — and whenever you're in the jet, to say a game's on offer
  hud.trophy.classList.toggle('live', (ringRun.state === 'running' && !underwater.active) || mode === 'jet');
  // ring-run panel: chevron points toward the next ring in screen space (camera looks from +x,+z)
  const b = ringRun.bearingTo(heli.position);
  if (b) {
    const dx = Math.sin(b.angle), dz = Math.cos(b.angle);
    const sx = (dx - dz) / Math.SQRT2, sy = (-dx - dz) / Math.SQRT2;
    hud.rrChevron.style.transform = `rotate(${(Math.atan2(sx, sy) * 180) / Math.PI - 90}deg)`;
  }
  const running = ringRun.state === 'running';
  hud.rr.classList.toggle('done', ringRun.state === 'done');
  hud.rrCount.textContent = running ? `${ringRun.next}/${ringRun.total}` : ringRun.state === 'done' ? `${ringRun.total}/${ringRun.total}` : `0/${ringRun.total}`;
  hud.rrTime.textContent = fmtTime(running ? ringRun.time : ringRun.lastResult ?? 0);
  hud.rrHint.textContent = running
    ? (b ? `Next ring ${Math.round(b.distance)} m ${b.altitude > 3 ? '↑' : b.altitude < -3 ? '↓' : '→'}` : '')
    : ringRun.state === 'done' ? 'Green ring to go again' : 'Fly through the green ring to start';

  hud.rotor.classList.toggle('hidden', onFoot || (!heli.landed && heli.spool > 0.98));
  hud.rotorFill.style.width = `${Math.round(heli.spool * 100)}%`;
  if (toastTimer > 0) { toastTimer -= dt; if (toastTimer <= 0) hud.toast.classList.add('hidden'); }

  // engine audio: rotors whenever they're turning (wherever you are), the jet when you're flying it
  const far = underwater.active || indoors; // engines are out of earshot underwater and indoors
  engines.update(
    { spool: heli.spool, lift: Math.max(0, heli.in.lift), distance: far ? 1e9 : player.distanceTo(heli.position), audible: !paused || mode !== 'heli' },
    { on: mode === 'jet' && !paused, speed: jet.speed, throttle: jet.in.throttle, airborne: jet.state === 'air', distance: far ? 1e9 : player.distanceTo(jet.position) },
    dt,
  );
  renderer.render(underwater.active ? underwater.scene : indoors ? gallery.scene : scene, camera);
}
requestAnimationFrame(frame);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
