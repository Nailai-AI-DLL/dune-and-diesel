import * as THREE from 'three/webgpu';
import './style.css';
import { Sound } from './audio/sound';
import { params } from './config/params';
import { isTime, Preferences, QUALITY, type Time } from './config/settings';
import { Tuning } from './config/tunables';
import { Bench } from './dev/bench';
import { FeelMeter } from './feel/feel';
import { laid, Particles } from './feel/particles';
import { TrackLayer } from './feel/tracks';
import { Wind } from './feel/wind';
import { isLang, lang, onLang, setLang, t as say, TITLE, type Key } from './i18n';
import { Devices } from './input/devices';
import { DumpLatch, findAim, MouseArm, simpleDozer, simpleGrader, simpleLoader, simpleRoller, simpleTanker, simpleTruck } from './input/simple';
import { HammerArm } from './input/simpleBreaker';
import { CraneHand, findCargo } from './input/simpleCrane';
import { blockAt, findWall, WreckerHand } from './input/simpleWrecker';
import { breakerCommand, craneCommand, dozerCommand, excavatorCommand, graderCommand, HoldTimer, loaderCommand, PAD, rollerCommand, tankerCommand, truckCommand, wreckerCommand } from './input/mapping';
import { restingBed } from './render/cabMotion';
import { grime } from './render/cabGlass';
import { BreakerModel } from './render/breakerModel';
import { CargoMesh } from './render/cargoMesh';
import { CraneModel } from './render/craneModel';
import { WallMesh } from './render/wallMesh';
import { WreckerModel } from './render/wreckerModel';
import { CameraRig, type CameraTarget } from './render/cameraRig';
import { DozerModel } from './render/dozerModel';
import { ExcavatorModel } from './render/excavatorModel';
import { ClodMesh } from './render/clods';
import { blowing, drying, groundMaterial } from './render/groundMaterial';
import { LoaderModel } from './render/loaderModel';
import { MarkMap } from './render/markMap';
import { ParticleMesh } from './render/particleMesh';
import { GraderModel } from './render/graderModel';
import { RollerModel } from './render/rollerModel';
import { createScene } from './render/scene';
import { TankerModel } from './render/tankerModel';
import { TerrainMesh } from './render/terrainMesh';
import { TruckModel } from './render/truckModel';
import { zoneMarkers } from './render/zoneMarkers';
import { AutoSave, openSave, snapshot as wholeSite, type Whole } from './save/autosave';
import { packSite, unpackSite } from './save/siteFile';
import { browserStore, claimSaving, keepStorage, within, type SiteStore } from './save/siteStore';
import { hasArm, VEHICLES, type Fleet, type VehicleName } from './sim/collide';
import { idleBreakerCommand, idleCommand, idleCraneCommand, idleDozerCommand, idleGraderCommand, idleLoaderCommand, idleRollerCommand, idleTankerCommand, idleTruckCommand, idleWreckerCommand } from './sim/command';
import { desertLand } from './sim/land';
import { sprayCenter } from './sim/tanker';
import { Site } from './sim/site';
import { MenuCamera } from './render/menuCamera';
import { Hints } from './ui/hints';
import { Menu } from './ui/menu';
import { TuningPanel } from './ui/tuningPanel';

const FRESH = 'dune-and-diesel-fresh', IMPORTED = 'dune-and-diesel-imported';
const STILL = { dx: 0, dy: 0, wheel: 0, padYaw: 0, padZoom: 0 };
const app = document.querySelector<HTMLElement>('#app')!;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 兩步之間的畫面狀態;速度等內部值不影響畫面 */
function interpolate<T extends Fleet[VehicleName]>(a: T, b: T, t: number): T {
  const out = { ...b } as Record<string, unknown>, from = a as unknown as Record<string, unknown>;
  for (const k in out) if (typeof out[k] === 'number') out[k] = mix(from[k] as number, out[k] as number, t);
  return out as unknown as T;
}

/** 讓瀏覽器下載一個檔案,檔名帶上現在的時間 */
function download(content: Blob, ending: string) {
  const a = document.createElement('a'), url = URL.createObjectURL(content);
  a.href = url; a.download = `dune-and-diesel-${new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace(/\D/g, '')}.${ending}`; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
/** 重新載入之後要做的事,只留給下一次 */
const leaveNote = (key: string) => { try { sessionStorage.setItem(key, '1'); } catch { /* 改從首頁開始 */ } };
const takeNote = (key: string) => { try { const on = sessionStorage.getItem(key) === '1'; sessionStorage.removeItem(key); return on; } catch { return false; } };

/** 瀏覽器封鎖網站資料時,讀取 localStorage 會直接拋錯 */
function storage() { try { return localStorage; } catch { return null; } }

const prefs = new Preferences(storage());
const applyLang = () => { document.documentElement.lang = lang(); };
onLang(applyLang);
// 檢查腳本可用 ?lang= 指定語言,不改變玩家的設定
const asked = new URLSearchParams(location.search).get('lang');
setLang(isLang(asked) ? asked : prefs.now.lang);
document.title = TITLE;

async function start() {
  const query = new URLSearchParams(location.search);
  // ?play 跳過首頁直接操作(檢查腳本用);?webgl 強制使用 WebGL2;?cell= 改格子大小;?bench= 量測效能;?size= 改場地邊長(只在量測時有效)
  const begun = performance.now();
  if (query.has('bench') && Number(query.get('size')) >= 64) params.world.size = Number(query.get('size'));
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: query.has('webgl') });
  await renderer.init();
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  app.append(renderer.domElement);

  const cell = Number(query.get('cell')) || params.soil.cell;
  // 系統要求減少動態時,預設不震動(仍可在面板打開)
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still) params.feel.shake = 0;
  let site: Site;
  // 量測效能時一律用預設值
  const tuning = new Tuning(params, query.has('bench') ? null : storage(), () => site.terrain.wake());
  site = new Site(params, cell, desertLand);
  let active: VehicleName = query.has('bench') && query.has('wall') ? 'wrecker' : 'excavator';
  // 量測與改格子大小時不讀也不存
  let store: SiteStore | null = null, mine = true, readable = false, seated = false, greeting: Key | '' = '', problem: Key | '' = '';
  if (!query.has('bench') && !query.has('cell')) try {
    mine = await claimSaving();
    if (mine) {
      store = browserStore();
      const found = await openSave(site, store);
      readable = true; active = found.active; seated = found.cab;
      greeting = ({ none: '', loaded: 'say.loaded', unfit: 'say.unfit' } as const)[found.result];
    } else problem = 'say.otherTab';
  } catch (e) { console.warn('無法使用存檔', e); problem = 'say.noRead'; }
  // ?time= 供檢查腳本指定時段,不改變玩家的設定;量測時預設白天
  const wanted = query.get('time'), opening: Time = isTime(wanted) ? wanted : query.has('bench') ? 'day' : prefs.now.time;
  const { scene, follow, update: updateScene, city, lights, setTime } = createScene(renderer, params.world.size, still, opening);
  const marks = new MarkMap(renderer, params.world.size), tracks = new TrackLayer(params);
  const models = {
    excavator: new ExcavatorModel(params.excavator, params.dig), truck: new TruckModel(params.truck),
    dozer: new DozerModel(params.dozer), loader: new LoaderModel(params.loader), roller: new RollerModel(params.roller), grader: new GraderModel(params.grader), tanker: new TankerModel(params.tanker), breaker: new BreakerModel(params.breaker, params.dig),
    crane: new CraneModel(params.crane, params.excavator, params.dig), wrecker: new WreckerModel(params.wrecker, params.excavator, params.dig),
  };
  const cargo = new CargoMesh(params, site.yard.items), wall = new WallMesh(params);
  const pose = (f: Fleet) => { models.crane.update(f.crane); models.wrecker.update(f.wrecker); models.excavator.update(f.excavator); models.truck.update(f.truck); models.dozer.update(f.dozer); models.loader.update(f.loader); models.roller.update(f.roller); models.grader.update(f.grader); models.tanker.update(f.tanker); models.breaker.update(f.breaker); };
  const ground = new TerrainMesh(site.terrain, groundMaterial({ texture: marks.target.texture, world: params.world.size, texels: marks.target.width }), site.zone), clods = new ClodMesh((x, z) => site.terrain.heightAt(x, z));
  const particles = new Particles((x, z) => site.terrain.heightAt(x, z)), effects = new ParticleMesh(particles);
  const wind = new Wind();
  const feel = new FeelMeter(), sound = new Sound(params.audio);
  scene.add(effects.group, ...VEHICLES.map((v) => models[v].root), cargo.group, wall.group, zoneMarkers(site.zone), ground.group, clods.mesh);
  const devices = new Devices(renderer.domElement);
  const rig = new CameraRig(params.camera, site.terrain);
  const hints = new Hints(document.body), panel = new TuningPanel(document.body, tuning);

  const resize = () => { const quality = query.has('bench') ? 'high' : prefs.now.quality; city.level(quality); renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * QUALITY[quality]); renderer.setSize(innerWidth, innerHeight); rig.resize(innerWidth / innerHeight); };
  addEventListener('resize', resize);
  resize();

  const snapshot = (): Fleet => ({ excavator: { ...site.excavator }, truck: { ...site.truck }, dozer: { ...site.dozer }, loader: { ...site.loader }, roller: { ...site.roller }, grader: { ...site.grader }, tanker: { ...site.tanker }, breaker: { ...site.breaker }, crane: { ...site.crane }, wrecker: { ...site.wrecker } });
  const lying = () => site.yard.items.map((c) => ({ ...c }));
  let prev = snapshot(), was = lying();
  const setInterior = () => { for (const v of VEHICLES) models[v].setInterior(rig.mode === 'cab' && active === v && !cinematic()); };
  const drive = (name: VehicleName) => {
    if (name === active) return;
    active = name;
    devices.letGo();
    arm.reset(); hammerArm.reset(); craneHand.reset(); wreckerHand.reset(); latch.reset();
    rig.jump();
    setInterior();
    outside();
  };
  const ray = new THREE.Raycaster();
  /** 點擊畫面上的機具;被地形擋住時不算 */
  const pick = (at: { x: number; y: number }) => {
    ray.setFromCamera(new THREE.Vector2(at.x, at.y), rig.camera);
    // 射線不會自動略過隱藏的零件(駕駛艙視角時的艙殼)
    const shown = (o: THREE.Object3D | null): boolean => !o || (o.visible && shown(o.parent));
    const hit = (o: THREE.Object3D) => ray.intersectObject(o, true).find((h) => shown(h.object))?.distance ?? Infinity;
    const [near, name] = VEHICLES.map((v) => [hit(models[v].root), v] as const).reduce((a, b) => (b[0] < a[0] ? b : a));
    if (near < hit(ground.group)) drive(name);
  };
  // 存檔狀態記的是文字代號,換語言時才能跟著換
  let warning: Key | '' = problem;
  const showSaving = (key: Key | '' = warning) => { warning = key; hints.warn(key && say(key)); panel.status(say(key || (autosave ? 'say.saving' : 'say.notSaving'))); };
  const seat = () => ({ active, cab: rig.mode === 'cab' });
  // 讀不到舊存檔時整場不存,以免蓋掉
  const autosave = store && readable ? new AutoSave(site, store, seat, (ok) => showSaving(ok ? '' : 'say.noWrite')) : null;
  /** 清掉存檔並重新載入,回到選機具 */
  const fresh = () => {
    if (!mine) { menu?.back(); hints.say(say('say.useOther')); return; }
    (autosave ? autosave.restart() : store ? within(store.setAside()) : Promise.resolve()).then(() => { leaveNote(FRESH); location.reload(); }, () => hints.say(say('say.clearFailed')));
  };
  let kept = false, asked = false;
  // 每次開啟頁面最多申請一次,免得瀏覽器一直跳詢問
  const askToKeep = (ask: boolean) => { if (!autosave || kept || (ask && asked)) return; asked ||= ask; void keepStorage(ask).then((on) => { kept = on; menu?.refresh('save'); }); };
  askToKeep(false);
  const exportSite = () => { packSite(wholeSite(site, seat())).then((b) => { download(b, 'dune'); hints.say(say('say.exported')); }, (e) => { console.warn('匯出失敗', e); hints.say(say('say.exportFailed')); }); };
  /** 選好、檢查過,等玩家確認的工地 */ let incoming: Whole | null = null, swapping = false;
  /** 有存檔但讀不到 */ const unread = !!store && !readable;
  const chooser = document.createElement('input'); chooser.type = 'file';
  const importSite = () => {
    if (!mine) { hints.say(say('say.useOther')); return; }
    if (!store) { hints.say(say('say.notSaving')); return; }
    chooser.value = ''; chooser.click();
  };
  chooser.addEventListener('change', () => {
    const file = chooser.files?.[0]; if (!file) return;
    unpackSite(file, new Site(params, cell, desertLand)).then((whole) => {
      // 等待時離開了這個畫面就當作取消
      if (menu?.screen !== 'save') return;
      incoming = whole;
      // 讀不到的存檔可能還在,同樣要先問
      if (touched || unread) menu.open('swap'); else swap();
    }, (e) => { console.warn('存檔檔案不能用', e); hints.say(say('say.badFile')); });
  });
  const swap = () => {
    if (!incoming || !store || swapping) return;
    swapping = true; const { state, tiles } = incoming;
    (autosave ? autosave.replace(incoming) : within(store.replace(state, tiles), 10000)).then(() => { leaveNote(IMPORTED); location.reload(); }, (e) => { console.warn('匯入失敗', e); swapping = false; hints.say(say('say.importFailed')); });
  };
  const labels = () => { showSaving(); panel.footer(say('tune.fresh'), say('tune.sure'), fresh); };
  labels(); onLang(labels);
  /** 只看不玩時不存,首頁才分得出有沒有玩過 */ let touched = greeting === 'say.loaded';
  if (autosave) {
    const keep = () => { if (touched) void autosave.flush(); };
    addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
    // 離開前越早開始寫越保險;之後若還有變動,pagehide 再補一次
    addEventListener('beforeunload', keep);
    addEventListener('pagehide', keep);
  }
  const hold = new HoldTimer(params.recover.hold);
  const step = 1 / params.sim.hz;
  let last = 0, acc = 0, stuck = 0, /** 敲不到或挖不動已持續幾秒;負值為剛提示過 */ idle = 0, /** 滑鼠模式頂不到水泥塊已持續幾秒 */ lost = 0, simple = false;
  let menu: Menu | null = null;
  /** 首頁與選機具時由展示鏡頭拍攝 */ const cinematic = () => menu?.screen !== null && menu?.screen !== undefined && (atHome || menu.screen === 'select');
  /** 在首頁(含從首頁打開的設定等);否則為遊戲中或暫停 */ let atHome = false;
  /** 滑鼠模式下平地機往哪一側排土,1 為左;接續時沿用存檔裡刀的方向 */ let cast = site.grader.angle < 0 ? -1 : 1;
  const latch = new DumpLatch(), arm = new MouseArm(), hammerArm = new HammerArm(), craneHand = new CraneHand(), wreckerHand = new WreckerHand(), aimRay = new THREE.Raycaster();
  /** 滑鼠模式的瞄準圈:白色為地面,黃色為卡車 */
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthTest: false }));
  ring.renderOrder = 6;
  scene.add(ring);
  /** 滑鼠模式開挖土機與破碎錘時,鏡頭不隨車身迴轉,否則游標指的地方會一直跑 */
  const outside = () => { if (simple && hasArm(active) && rig.mode === 'cab') { rig.toggle(); setInterior(); } };
  /** 按了掛鉤鍵,等下一個模擬步處理 */ let hooking = false;
  const ready = performance.now();
  const bench = Bench.fromUrl(() => ({ cell, size: params.world.size, startupMs: Math.round(ready - begun), geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, backend: 'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL2' }));

  // ?view=cab:坐在駕駛艙內量測;?ride=truck 等可指定坐哪一台
  if (bench && query.get('view') === 'cab') { const ride = VEHICLES.find((v) => v === query.get('ride')); if (ride) active = ride; rig.toggle(); setInterior(); }
  if (seated) { rig.toggle(); setInterior(); }
  if (bench) sound.wake();
  // 量測時卸土區同時有土在沉降,涵蓋兩處地形一起更新的情況
  if (bench) for (let i = 0; i < 40; i++) site.terrain.deposit(site.zone.x - 5 + (i % 8) * 1.4, site.zone.z - 4 + Math.floor(i / 8) * 2, 1, 1.5);

  /** 行駛揚起的塵土與空中落土帶出的細塵 */
  const wetAt = (x: number, z: number) => site.terrain.wetAt(x, z);
  const trail = (dt: number) => {
    const t = site.truck, e = site.excavator, w = site.tanker, amount = params.feel.dust * dt;
    /** 濕地上揚不起塵 */
    const puff = (x: number, y: number, z: number, n: number, size: number, alpha: number, rise?: number) => particles.puff(x, y, z, n * laid(wetAt(x, z)), size, alpha, rise);
    const behind = (s: { x: number; y: number; z: number; heading: number }, r: number) => [s.x + Math.sin(s.heading) * r, s.y + 0.2, s.z + Math.cos(s.heading) * r] as const;
    if (Math.abs(t.vel.drive) > 1) puff(...behind(t, params.truck.rearAxle), Math.abs(t.vel.drive) * 2.2 * amount, 1.5, 0.36);
    const l = site.loader, d = site.dozer;
    if (Math.abs(l.vel.drive) > 1) puff(...behind(l, params.loader.rearAxle), Math.abs(l.vel.drive) * 2.2 * amount, 1.4, 0.33);
    if (feel.now.dozerSpeed > 0.3) puff(...behind(d, -1.2), feel.now.dozerSpeed * 3 * amount, 1.5, 0.22, 0.3);
    if (feel.now.tracks > 0.2) puff(...behind(e, 0), feel.now.tracks * 5 * amount, 1.5, 0.22, 0.3);
    if (feel.now.breakerSpeed > 0.2) puff(...behind(site.breaker, 0), feel.now.breakerSpeed * 5 * amount, 1.5, 0.22, 0.3);
    if (feel.now.rollerSpeed > 0.5) puff(...behind(site.roller, params.roller.rearAxle), feel.now.rollerSpeed * 1.6 * amount, 1.3, 0.22, 0.3);
    if (feel.now.graderSpeed > 1) puff(...behind(site.grader, params.grader.rearAxle), feel.now.graderSpeed * 2 * amount, 1.4, 0.3);
    if (feel.now.tankerSpeed > 1) puff(...behind(w, params.tanker.rearAxle), feel.now.tankerSpeed * 2.2 * amount, 1.5, 0.36);
    if (feel.now.craneSpeed > 1) puff(...behind(site.crane, params.crane.rearAxle), feel.now.craneSpeed * 2.2 * amount, 1.4, 0.33);
    if (feel.now.wreckerSpeed > 0.2) puff(...behind(site.wrecker, 0), feel.now.wreckerSpeed * 5 * amount, 1.5, 0.22, 0.3);
    if (w.flow > 0.3) {
      const { spray } = params.tanker, at = sprayCenter(w, params.tanker), side = (Math.random() - 0.5) * spray.width * 0.85, x = at.x + Math.cos(w.heading) * side, z = at.z - Math.sin(w.heading) * side;
      particles.mist(x, site.terrain.heightAt(x, z) + 0.1, z, 26 * w.flow * dt, 0.7, 0.2);
    }
    particles.veil(site.clods, params.feel.dust, dt);
  };
  const ear = new THREE.Vector3();
  /** 聲源相對鏡頭的左右與遠近 */
  const place = (s: { x: number; y: number; z: number }) => {
    ear.set(s.x, s.y + 1.5, s.z).applyMatrix4(rig.camera.matrixWorldInverse);
    const d = ear.length();
    return { pan: Math.max(-0.7, Math.min(0.7, ear.x / Math.max(d, 8))), near: Math.min(1, 12 / Math.max(12, d)) };
  };

  drying.value = site.terrain.dried;
  // 進場前把所有材質編譯好並實際畫一次,避免開始操作後才停頓
  pose(site); cargo.update(site.yard.items, site.crane.held, { x: site.crane.hookX, y: site.crane.hookY, z: site.crane.hookZ });
  wall.update(site.wall, 1); wall.warm(); effects.warm(); clods.warm();
  follow(site[active].x, site[active].y, site[active].z);
  rig.update({ ...site[active], facing: site[active].heading + (hasArm(active) ? site[active].swing : 0), ahead: 2.5, up: 1.8 }, models[active].eye, devices.takeCamera(), 0);
  // 接續的機具可能在坑裡,先讓鏡頭移到看得見的位置
  if (greeting) for (let i = 0; i < 40; i++) rig.update({ ...site[active], facing: site[active].heading + (hasArm(active) ? site[active].swing : 0), ahead: 2.5, up: 1.8 }, models[active].eye, devices.takeCamera(), 0.1);
  marks.update([], tracks.update(site), cell);
  updateScene(rig.camera, 0);
  // 斗內的土、升起的油壓缸平時隱藏,畫面外的機具也不會畫;這一次全部畫出來
  const everything = () => {
    const parts: [THREE.Object3D, boolean, boolean][] = [];
    for (const root of [cargo.group, wall.group, ...VEHICLES.map((v) => models[v].root)]) root.traverse((o) => { parts.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
    return () => { for (const [o, visible, culled] of parts) { o.visible = visible; o.frustumCulled = culled; } };
  };
  const restore = everything();
  await renderer.compileAsync(scene, rig.camera);
  renderer.render(scene, rig.camera);
  restore();
  let present = opening, chosen = opening, /** 正在換時段:畫面停在原處,選單仍可操作 */ changing: Promise<void> | null = null;
  const note = document.createElement('p'); note.className = 'changing'; note.setAttribute('role', 'status'); note.hidden = true; document.body.append(note);
  /** 第一次換到某個時段要編譯新的著色器。交給背景做完再畫,否則會整頁凍住數十秒;途中又改選時以最後選的為準 */
  const changeTime = (time: Time) => {
    chosen = time;
    return (changing ??= (async () => {
      note.textContent = say('say.changing'); note.hidden = false;
      // 先讓提示出現,才開始吃力的工作
      await new Promise((r) => setTimeout(r, 60));
      try {
        while (present !== chosen) {
          present = chosen; setTime(present); lights.update(models[active].root, false, hasArm(active));
          const back = everything();
          try { await renderer.compileAsync(scene, rig.camera); renderer.render(scene, rig.camera); } finally { back(); setInterior(); }
        }
      } catch (e) { console.warn('換時段時編譯失敗', e); } finally { note.hidden = true; last = performance.now(); changing = null; }
    })());
  };
  ring.visible = false;
  await new Promise(requestAnimationFrame);
  last = performance.now();

  const setSimple = (on: boolean) => { simple = on; devices.letGo(); arm.reset(); hammerArm.reset(); craneHand.reset(); wreckerHand.reset(); latch.reset(); outside(); };
  setSimple(prefs.now.simple && !bench);
  sound.muted = prefs.now.muted;
  // 靜音時調音量,就是想聽到聲音;設定頁與調參面板都適用
  tuning.onSet = (path) => { if (path === 'audio.volume' && sound.muted) { sound.muted = false; prefs.set({ muted: false }); } };
  if (!prefs.now.hints) hints.toggle();
  const shot = new MenuCamera(site.terrain, still);
  let photo = false;
  /** 把剛畫完的畫面存成圖片 */
  const takePhoto = () => {
    const from = renderer.domElement, to = document.createElement('canvas');
    to.width = from.width; to.height = from.height;
    to.getContext('2d')!.drawImage(from, 0, 0);
    to.toBlob((b) => {
      if (!b) { hints.say(say('photo.failed')); return; }
      download(b, 'png');
      hints.say(say('photo.done'));
    }, 'image/png');
  };
  const canvas = renderer.domElement;
  menu = new Menu(document.body, {
    settings: prefs.now, tuning, active: () => active, hasSite: () => touched, dug: () => site.dug,
    change(s) { prefs.set(s); if (s.simple !== undefined) setSimple(s.simple); if (s.quality) resize(); if (s.time) void changeTime(s.time); if (s.muted !== undefined) sound.muted = s.muted; if (s.hints !== undefined && s.hints !== hints.on) hints.toggle(); },
    play(v) {
      if (v) drive(v);
      if (!touched || greeting) { if (greeting) hints.say(say(greeting)); greeting = ''; }
      touched = true; atHome = false; askToKeep(true);
      menu!.close();
      canvas.focus({ preventScroll: true });
    },
    // 暫停只是凍結,自動挖土與升斗會接著做;離開才取消
    home() { atHome = true; arm.reset(); hammerArm.reset(); craneHand.reset(); wreckerHand.reset(); latch.reset(); panel.hide(); menu!.open('home'); if (autosave) void autosave.flush(); },
    fresh, savePhoto() { photo = true; },
    kept: () => (!autosave ? 'off' : kept ? 'kept' : 'loose'), exportSite, importSite, unread: () => unread, incoming: () => incoming?.state.site.dug ?? 0, swap,
  });
  let wasPlaying = true, wasCinematic = false;
  const settle = (playing: boolean) => {
    if (playing !== wasPlaying) { devices.sleep(!playing); hints.show(playing); if (!playing) panel.hide(); }
    if (cinematic() !== wasCinematic) { shot.cut(rig.camera); rig.jump(); }
    wasPlaying = playing; wasCinematic = cinematic();
    setInterior();
  };
  if (!bench && !query.has('play')) {
    const restarted = takeNote(FRESH), imported = takeNote(IMPORTED);
    atHome = true;
    menu.open('home');
    if (restarted) menu.open('select');
    if (imported) { settle(false); hints.say(say('say.imported')); }
    shot.start();
  } else { touched = true; askToKeep(true); if (greeting) hints.say(say(greeting)); greeting = ''; }
  document.querySelector('.boot')?.remove();

  renderer.setAnimationLoop(() => {
    if (changing) return;
    const now = performance.now();
    const elapsed = now - last;
    const real = Math.min((now - last) / 1000, params.sim.maxStepsPerFrame * step);
    last = now;
    devices.poll();
    menu?.poll(devices.pad);
    const playing = !menu?.screen, frozen = !playing && !atHome;
    // 換到選單或回到操作時,放開所有按鍵並切換顯示
    if (playing !== wasPlaying || cinematic() !== wasCinematic) settle(playing);
    const dt = frozen ? 0 : real;
    /** 滑鼠模式這一幀按下的動作,等瞄準位置更新後再處理 */ let press: 'dig' | 'dump' | null = null;
    for (const a of playing ? devices.takeActions() : (devices.takeActions(), [])) {
      if (a === 'toggleView') {
        if (simple && hasArm(active)) hints.say(say('say.outsideOnly'));
        else { rig.toggle(); setInterior(); }
      } else if (a === 'toggleSimple') {
        setSimple(!simple); prefs.set({ simple });
        hints.say(say(simple ? 'say.mouse' : 'say.sticks'));
      }
      else if (a === 'leftPress') press = 'dig';
      else if ((a === 'space' || a === 'hook') && active === 'crane') { if (!simple) hooking = true; }
      else if (a === 'hook') continue;
      else if (a === 'rightClick' || a === 'space') { if (a === 'rightClick' || active === 'excavator') press = 'dump'; }
      else if (a === 'toggleHints') prefs.set({ hints: hints.toggle() });
      else if (a === 'menu') menu?.open('pause');
      else if (a === 'toggleSound') { prefs.set({ muted: sound.toggle() }); hints.say(say(sound.muted ? 'say.muted' : 'say.unmuted')); }
      else if (a === 'toggleTuning') panel.toggle();
      else drive(a === 'switchVehicle' ? VEHICLES[(VEHICLES.indexOf(active) + 1) % VEHICLES.length] : VEHICLES[(Number(a.slice(-1)) || 10) - 1]);
    }
    const click = devices.takeClick();
    if (click && playing && !simple) pick(click);
    if (hold.update(playing && (devices.keys.has('KeyR') || !!devices.pad?.buttons[PAD.MENU]), dt)) {
      arm.reset(); hammerArm.reset(); craneHand.reset(); wreckerHand.reset(); latch.reset();
      hints.say(say(site.recover(active) ? 'say.recovered' : 'say.noFlat'));
      prev = snapshot(); was = lying();
      rig.jump();
    }
    const input = [devices.keys, devices.pad, params.input.padDeadzone] as const;
    if (simple && press === 'dump' && (active === 'truck' || active === 'loader')) latch.press(site[active].load);
    // 不是用滑鼠開平地機時跟著刀的實際方向,切換操作方式才不會自己換邊
    if (!simple || active !== 'grader') cast = site.grader.angle < 0 ? -1 : 1;
    else if (press === 'dump') cast = -cast;
    const buttons = { work: devices.work, dump: devices.keys.has('Space') || latch.active(active === 'truck' || active === 'loader' ? site[active].load : 0) }, mouse = playing && simple && active === 'excavator', mouseHammer = playing && simple && active === 'breaker', mouseCrane = playing && simple && active === 'crane', mouseBall = playing && simple && active === 'wrecker';
    const cargoAt = (at: { x: number; y: number } | null) => {
      if (!at) return null;
      aimRay.setFromCamera(new THREE.Vector2(at.x, at.y), rig.camera);
      return findCargo(site, aimRay.ray.origin, aimRay.ray.direction);
    };
    const aimAt = (at: { x: number; y: number } | null) => {
      if (!at) return null;
      aimRay.setFromCamera(new THREE.Vector2(at.x, at.y), rig.camera);
      return findAim(site, aimRay.ray.origin, aimRay.ray.direction);
    };
    const aimBlock = (at: { x: number; y: number } | null) => {
      if (!at) return null;
      aimRay.setFromCamera(new THREE.Vector2(at.x, at.y), rig.camera);
      const q = findWall(site, aimRay.ray.origin, aimRay.ray.direction); return q && { x: q.x, y: q.y, z: q.z, truck: false };
    };
    const aimedBlock = (at: { x: number; y: number } | null) => { if (!at) return false; aimRay.setFromCamera(new THREE.Vector2(at.x, at.y), rig.camera); return blockAt(site, aimRay.ray.origin, aimRay.ray.direction); };
    const aim = mouse ? aimAt(devices.pointer) : mouseHammer ? aimBlock(devices.pointer) : null;
    const over = mouseCrane ? cargoAt(devices.pointer) : null;
    const swingAt = () => { if (!mouseBall || !devices.pointer) return null; aimRay.setFromCamera(new THREE.Vector2(devices.pointer.x, devices.pointer.y), rig.camera); return findWall(site, aimRay.ray.origin, aimRay.ray.direction); };
    const target2 = swingAt();
    if (mouseCrane && press === 'dig') { const why = craneHand.press(site, cargoAt(devices.pressedAt)); if (why) hints.say(say(why === 'far' ? 'say.hookPick' : 'say.hookReach')); }
    if (mouseCrane && press === 'dump') craneHand.spin(site);
    if (mouseCrane && craneHand.takeFailure()) hints.say(say('say.hookReach'));
    if (mouse && press === 'dig' && aimedBlock(devices.pressedAt)) hints.say(say('say.block'));
    else if (mouse && press === 'dig') {
      const why = arm.dig(site, aimAt(devices.pressedAt));
      if (why) hints.say(say(({ full: 'say.full', blocked: 'say.blocked', rock: 'say.rock' } as const)[why]));
    }
    if (mouse && press === 'dump' && arm.dump(site, aimAt(devices.pressedAt)) === 'far') hints.say(say('say.far'));
    if (mouse && arm.takeFailure()) hints.say(say('say.sticky'));
    const cmd = active === 'excavator' ? (simple ? idleCommand() : excavatorCommand(...input)) : idleCommand();
    const truckCmd = active === 'truck' ? (simple ? simpleTruck(devices.keys, buttons) : truckCommand(...input)) : { ...idleTruckCommand(), brake: true };
    const dozerCmd = active === 'dozer' ? (simple ? simpleDozer(site, devices.keys, buttons) : dozerCommand(...input)) : idleDozerCommand();
    const loaderCmd = active === 'loader' ? (simple ? simpleLoader(site, devices.keys, buttons) : loaderCommand(...input)) : { ...idleLoaderCommand(), brake: true };
    // 沒人開或回到首頁時,壓路機停下振動
    const rollerCmd = active === 'roller' && !atHome ? (simple ? simpleRoller(devices.keys, buttons) : rollerCommand(...input)) : { ...idleRollerCommand(), brake: true, shake: -1 };
    const graderCmd = active === 'grader' && !atHome ? (simple ? simpleGrader(site, devices.keys, buttons, cast) : graderCommand(...input)) : { ...idleGraderCommand(), brake: true };
    // 沒人開或回到首頁時停止灑水
    const tankerCmd = active === 'tanker' && !atHome ? (simple ? simpleTanker(devices.keys, buttons) : tankerCommand(...input)) : { ...idleTankerCommand(), brake: true, spray: -1 };
    // 沒人開或回到首頁時停止敲擊
    const breakerCmd = active === 'breaker' && !atHome && !simple ? breakerCommand(...input) : idleBreakerCommand();
    // 沒人開或回到首頁時停下,吊著的東西留在半空中
    const craneCmd = active === 'crane' && !atHome && !simple ? craneCommand(...input) : { ...idleCraneCommand(), brake: true };
    const wreckerCmd = active === 'wrecker' && !atHome && !simple ? wreckerCommand(...input) : idleWreckerCommand();
    if (active !== 'crane' || atHome || simple) hooking = false;
    let stepped = 0;
    for (acc += dt; acc >= step; acc -= step) {
      stepped += step;
      prev = snapshot(); was = lying();
      if (mouseCrane) Object.assign(craneCmd, craneHand.command(site, over, devices.keys, step)); else { craneCmd.hook = hooking ? 1 : 0; hooking = false; }
      if (mouseBall) Object.assign(wreckerCmd, wreckerHand.command(site, target2, devices.work, devices.keys, step));
      if (mouse) Object.assign(cmd, arm.command(site, aim, devices.keys, step));
      if (mouseHammer) Object.assign(breakerCmd, hammerArm.command(site, aim, devices.work, devices.keys));
      if (bench && query.has('wall')) bench.topple(site.wall, step);
      site.step(bench ? bench.pilot.command(site, step) : cmd, step, truckCmd, bench ? bench.dozer(step) : dozerCmd, loaderCmd, rollerCmd, graderCmd, tankerCmd, breakerCmd, craneCmd, bench && query.has('wall') ? bench.wrecker(step) : wreckerCmd);
    }
    if (touched) autosave?.update(dt);
    if (site.hooked) { const why = ({ far: 'say.hookFar', buried: 'say.hookBuried', machine: 'say.hookMachine', grab: '', drop: '' } as const)[site.hooked]; if (why) hints.say(say(why)); site.hooked = null; }
    // 敲不到或挖不動時說明原因,不然像故障
    if (active === 'breaker') {
      idle = breakerCmd.hit > 0.5 && !site.breaker.touching ? idle + dt : Math.min(0, idle + dt);
      if (idle > 1.2) { hints.say(say('say.noTouch')); idle = -6; }
      // 滑鼠模式按住卻一直頂不到水泥塊:多半是還立得太高
      lost = mouseHammer && devices.work && !breakerCmd.drive && !breakerCmd.turn && !site.breaker.touching && hammerArm.onBlock(site) ? lost + dt : 0;
      if (lost > 5) { hints.say(say('say.tall')); lost = -10; }
    } else if (active === 'excavator') {
      idle = site.scraping ? idle + dt : Math.min(0, idle + dt);
      if (idle > 0.6) { hints.say(say('say.rock')); idle = -12; }
    }
    // 太陡而停下時說明原因
    if (active !== 'excavator' && active !== 'breaker') {
      const m = site[active], gas = { wrecker: wreckerCmd, crane: craneCmd, truck: truckCmd, dozer: dozerCmd, loader: loaderCmd, roller: rollerCmd, grader: graderCmd, tanker: tankerCmd }[active].drive;
      stuck = m.steep && Math.abs(gas) > 0.5 && Math.abs(m.vel.drive) < 0.15 && (!('ease' in m) || m.ease > 0.5) ? stuck + dt : 0;
      if (stuck > 0.7) { hints.say(say('say.steep')); stuck = -4; }
    }
    const simulated = performance.now();
    const t = acc / step, view: Fleet = {
      excavator: interpolate(prev.excavator, site.excavator, t), truck: interpolate(prev.truck, site.truck, t),
      dozer: interpolate(prev.dozer, site.dozer, t), loader: interpolate(prev.loader, site.loader, t), roller: interpolate(prev.roller, site.roller, t), grader: interpolate(prev.grader, site.grader, t), tanker: interpolate(prev.tanker, site.tanker, t), breaker: interpolate(prev.breaker, site.breaker, t),
      // 吊著第幾件不能取中間值
      crane: { ...interpolate(prev.crane, site.crane, t), held: site.crane.held },
      // 拉索有沒有收緊不能取中間值
      wrecker: { ...interpolate(prev.wrecker, site.wrecker, t), pull: site.wrecker.pull },
    };
    models.roller.clock += stepped; models.tanker.clock += stepped;
    drying.value = site.terrain.dried;
    pose(view);
    cargo.update(site.yard.items.map((c, i) => { const o = was[i] ?? c, k = (a: number, b: number) => a + (b - a) * t; return { ...c, x: k(o.x, c.x), y: k(o.y, c.y), z: k(o.z, c.z), heading: k(o.heading, c.heading), slope: k(o.slope, c.slope) }; }), site.crane.held, { x: view.crane.hookX, y: view.crane.hookY, z: view.crane.hookZ });
    wall.update(site.wall, t);
    ground.update();
    marks.update(ground.moved, tracks.update(site), cell * 2.4);
    clods.update(site.clods);
    const happenings = site.takeHappenings();
    feel.update(site, happenings, active, stepped);
    particles.react(happenings, params.feel.dust, wetAt);
    trail(dt);
    if (rig.mode === 'cab') {
      const n = feel.now, tremor = params.feel.shake;
      if (active === 'excavator') models.excavator.interior.update(cmd, view.excavator, { load: n.load, hydraulics: n.hydraulics, tremor }, dt);
      else if (active === 'truck') models.truck.interior.update({ ...truckCmd, bed: restingBed(truckCmd.bed, view.truck.bed, simple) }, view.truck, { load: n.throttle, hydraulics: n.ram, tremor }, dt);
      else if (active === 'dozer') models.dozer.interior.update(dozerCmd, view.dozer, { load: n.dozerLoad, hydraulics: n.tool, tremor }, dt);
      else if (active === 'roller') models.roller.interior.update(rollerCmd, view.roller, { load: n.rollerThrottle, hydraulics: 0, tremor }, dt);
      else if (active === 'grader') models.grader.interior.update(graderCmd, view.grader, { load: n.graderThrottle, hydraulics: n.tool, tremor }, dt);
      else if (active === 'tanker') models.tanker.interior.update(tankerCmd, view.tanker, { load: n.tankerThrottle, hydraulics: 0, tremor }, dt);
      else if (active === 'breaker') models.breaker.interior.update(breakerCmd, view.breaker, { load: n.breakerLoad, hydraulics: n.hydraulics, tremor }, dt);
      else if (active === 'crane') models.crane.interior.operate(craneCmd, view.crane, site.terrain.heightAt(view.crane.hookX, view.crane.hookZ), { load: n.craneLoad, hydraulics: n.hydraulics, tremor }, dt);
      else if (active === 'wrecker') models.wrecker.interior.operate(wreckerCmd, view.wrecker, site.terrain.heightAt(view.wrecker.ballX, view.wrecker.ballZ), { load: n.wreckerLoad, hydraulics: n.hydraulics, tremor }, dt);
      else models.loader.interior.update(loaderCmd, view.loader, { load: n.loaderThrottle, hydraulics: n.tool, tremor }, dt);
    }
    grime.value = params.feel.glass;
    wind.update(dt);
    // 系統要求減少動態時不吹沙
    const blow = still ? 0 : params.feel.dust;
    particles.drift(view[active].x, view[active].z, wind, blow, dt, wetAt);
    blowing.travel.value = wind.travel; blowing.strength.value = wind.gust * Math.min(1, blow);
    particles.update(dt, wind);
    const updated = performance.now();
    const me = view[active];
    // 展示鏡頭拍的可能是還沒換過去的那一台
    const reachOf = (c: { boom: number; extend: number }) => 0.5 * (params.crane.boomPivot.r + Math.cos(c.boom) * c.extend);
    const target: CameraTarget = {
      x: me.x, y: me.y, z: me.z, up: 1.8, ahead: { excavator: 2.5, truck: 0, dozer: 1.5, loader: 1.5, roller: 0.6, grader: 0, tanker: 0, breaker: 2.5, crane: reachOf(view.crane), wrecker: 0.5 * (params.wrecker.boomPivot.r + Math.cos(view.wrecker.boom) * params.wrecker.boomLength) }[active], wide: active === 'crane' ? 1.35 : active === 'wrecker' ? 1.5 : 1,
      facing: me.heading + (hasArm(active) && !simple ? view[active].swing : 0),
    };
    const shown = menu?.screen === 'select' ? menu.looking : active, star = view[shown], show = cinematic();
    if (show) follow(star.x, star.y, star.z); else follow(target.x, target.y, target.z);
    // 吊車:雙搖桿模式也標出吊鉤正下方,掛得到時變黃
    const c = view.crane, under = active === 'crane' && playing && (!simple || !craneHand.busy) ? { x: c.hookX, y: site.terrain.heightAt(c.hookX, c.hookZ), z: c.hookZ, truck: c.held < 0 && (simple ? (over?.item ?? -1) >= 0 : site.yard.near({ x: c.hookX, y: c.hookY, z: c.hookZ }).index >= 0) } : null;
    // 破壞球:標出鋼球正下方
    const b = view.wrecker, below = active === 'wrecker' && playing ? { x: b.ballX, y: site.terrain.heightAt(b.ballX, b.ballZ), z: b.ballZ, truck: false } : null;
    const mark = below ? below : mouse ? arm.spot : mouseHammer ? hammerArm.spot : mouseCrane && craneHand.busy ? craneHand.spot : under;
    ring.visible = !!mark;
    if (mark) {
      // 坐在駕駛艙裡時,圈要被車內的東西擋住
      const inside = rig.mode === 'cab'; if (ring.material.depthTest !== inside) { ring.material.depthTest = inside; ring.material.needsUpdate = true; }
      ring.position.set(mark.x, mark.y + (inside ? 0.12 : 0.05), mark.z); ring.material.color.set(mark.truck ? 0xf2bd4b : 0xffffff); }
    const input2 = devices.takeCamera();
    if (show) shot.update(rig.camera, star, real, menu?.screen === 'select', hasArm(shown));
    else { rig.update(target, models[active].eye, playing || menu?.screen === 'photo' ? input2 : STILL, real, frozen ? 0 : feel.now.shake * params.feel.shake); shot.blend(rig.camera, real, rig.mode === 'cab'); }
    updateScene(rig.camera, dt);
    sound.duck = playing ? 1 : atHome ? 0.35 : 0;
    lights.update(models[shown].root, rig.mode === 'cab' && !show, hasArm(shown));
    effects.update(rig.camera, lights.shining);
    sound.update(feel.now, params.audio, {
      digger: place(view.excavator), truck: place(view.truck), dozer: place(view.dozer), loader: place(view.loader), roller: place(view.roller), grader: place(view.grader), tanker: place(view.tanker), breaker: place(view.breaker), crane: place(view.crane), wrecker: place(view.wrecker), clank: place(feel.spots.clank), crash: place(feel.spots.crash), active: place(me), cut: place(feel.spots.cut),
      land: place(feel.spots.land), slide: place(feel.spots.slide),
    }, rig.mode === 'cab', dt);
    const driving = hasArm(active) && !simple && (devices.keys.has('ShiftLeft') || devices.keys.has('ShiftRight') || !!devices.pad?.buttons[PAD.LB]);
    const [f, l, lift, curl] = active === 'truck' ? [truckCmd.drive, truckCmd.steer, truckCmd.bed, 0]
      : active === 'dozer' ? [dozerCmd.drive, dozerCmd.turn, dozerCmd.blade, 0]
      : active === 'loader' ? [loaderCmd.drive, loaderCmd.steer, loaderCmd.arm, loaderCmd.tilt]
      : active === 'roller' ? [rollerCmd.drive, rollerCmd.steer, -rollerCmd.shake, 0]
      : active === 'tanker' ? [tankerCmd.drive, tankerCmd.steer, -tankerCmd.spray, 0]
      : active === 'grader' ? [graderCmd.drive, graderCmd.steer, graderCmd.blade, graderCmd.angle]
      : active === 'crane' ? [driving ? craneCmd.drive : craneCmd.extend, driving ? craneCmd.steer : craneCmd.swing, craneCmd.hoist, driving ? craneCmd.spin : craneCmd.boom]
      : active === 'wrecker' ? [driving ? wreckerCmd.drive : -wreckerCmd.pull, driving ? wreckerCmd.turn : wreckerCmd.swing, wreckerCmd.hoist, wreckerCmd.boom]
      : ((c) => [driving ? c.drive : c.stick, driving ? c.turn : c.swing, c.boom, c.bucket])(active === 'breaker' ? breakerCmd : cmd);
    if (playing) hints.update(devices.keys, {
      vehicle: active, driving, simple, work: mouse ? arm.digging : mouseCrane ? craneHand.busy : active === 'crane' ? devices.keys.has('Space') || !!devices.pad?.buttons[PAD.RT] : active === 'wrecker' ? wreckerCmd.pull > 0.1 : active === 'breaker' ? breakerCmd.hit > 0.5 : buttons.work, dump: mouse ? arm.phase === 'dump' : buttons.dump, hold: hold.progress,
      on: simple ? [] : [f > 0, l > 0, f < 0, l < 0, lift < 0, curl > 0, lift > 0, curl < 0],
    });
    renderer.render(scene, rig.camera);
    if (photo) { photo = false; takePhoto(); }
    bench?.frame(elapsed, simulated - now, updated - simulated, performance.now() - updated, site.terrain.activeCells);
  });

  if (import.meta.env.DEV) Object.assign(window, { __game: { city, lights, setTime: changeTime, site, feel, particles, wind, sound, tuning, rig, renderer, autosave, devices, hammerArm, menu, prefs, get active() { return active; } } });
}

start().catch((err) => {
  console.error(err);
  const el = document.createElement('p');
  el.className = 'fatal';
  document.querySelector('.boot')?.remove();
  el.textContent = say('fatal');
  app.append(el);
});
