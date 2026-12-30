// 從固定角度拍一組畫面,改畫面前後各拍一次即可對照。用法:node scripts/shots.mjs <輸出資料夾> [查詢字串] [只拍這些角度,逗號分隔]
// 例:node scripts/shots.mjs docs/images/before;node scripts/shots.mjs /tmp/out webgl street,pit
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [out, query = '', only = ''] = process.argv.slice(2);
if (!out) throw new Error('請指定輸出資料夾');
const chrome = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 同一專案只能開一個開發伺服器:已在執行就直接沿用,沒有才自己啟動
const WEB = Number(process.env.WEB ?? 5199), CDP = Number(process.env.CDP ?? 9334);
const alive = () => fetch(`http://localhost:${WEB}/`).then((r) => r.ok).catch(() => false);
/** 鏡頭:水平角、俯角、距離(公尺) */
const look = (yaw, pitch, distance) => `Object.assign(g.rig,{yaw:${yaw},pitch:${pitch},distance:${distance}});`;
const pit = `for(let x=-3;x<=3;x+=.25)for(let z=4;z<=9;z+=.25)g.site.terrain.cut(x,z,-2.6+Math.max(0,Math.abs(x)-1.5)*1.2);for(let i=0;i<30;i++)g.site.terrain.deposit(-6+Math.random(),6+Math.random()*2,.8,1.2,i%3?1:0);`;
// 依序拍攝;pit 之後的角度都會看到坑
const VIEWS = {
  start: look(0.49, 0.35, 14), street: look(0.2, 0.1, 22), east: look(1.6, 0.12, 22), south: look(3.1, 0.12, 22), west: look(-1.6, 0.12, 22),
  high: look(0.6, 0.6, 40), close: look(2.4, 0.3, 6.5),
  drive: look(2.6, 0.5, 16) + `const t=g.site.truck;let i=0;const go=setInterval(()=>{t.z+=.1;if(++i>100)clearInterval(go)},16);`,
  pit: pit + look(0.6, 0.7, 13), pitlow: look(-0.9, 0.25, 11),
  // 倒土與卸土:直接擺出姿勢,拍土正在往下掉的瞬間
  pour: look(1.3, 0.12, 9) + `const e=g.site.excavator;e.load=1;e.mix=1;e.bucket=1.4;const go=setInterval(()=>{e.bucket-=.06;if(e.bucket<-.4)clearInterval(go)},16);`,
  tip: `g.rig.update=()=>{const t=g.site.truck,r=g.rig;r.camera.position.set(t.x+7,t.y+2.2,t.z-9);r.camera.lookAt(t.x,t.y+1,t.z-3.5)};const t=g.site.truck;t.load=10;t.mix=.6;const go=setInterval(()=>{t.bed=Math.min(.8,t.bed+.02);if(t.bed>=.8)clearInterval(go)},16);`,
  wind: `delete g.rig.update;` + look(0.2, 0.12, 20) + `if(g.wind)g.wind.time=4.5;`,
};
const zoom = (from, to, fov = 20) => `g.rig.update=()=>{const c=g.rig.camera;c.position.set(${from});c.lookAt(${to});c.fov=${fov};c.updateProjectionMatrix()};`;
// 機具近照:只在指名時拍,例:"" exSide,exCab;加其他機具時照樣補一組
const near = (machine, from, to) => `${machine === 'truck' ? '' : `g.site.truck.x=${machine === 'grader' ? 40 : 20};`}g.rig.update=()=>{const t=g.site.${machine},c=g.rig.camera;c.position.set(t.x+${from[0]},t.y+${from[1]},t.z+${from[2]});c.lookAt(t.x+${to[0]},t.y+${to[1]},t.z+${to[2]})};`;
const STILL = '{stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,undefined,undefined';
// 破碎錘:開到露頭上敲一段時間。steps 為敲的步數,each 為每敲幾步換一次方向
// 拆除循環:整棟倒下後,破碎錘在正面敲外側的塊;敲碎 n 塊,留最後一塊敲到一半
const CRACK = (n) => `{g.menu.host.play('breaker');const w=g.site.wall,{at}=w,b=g.site.breaker,I={stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0,hit:0},go=(c,k)=>{for(let i=0;i<k;i++)g.site.step(${STILL},undefined,{...I,...c})};Object.assign(g.site.wrecker,{x:-37,z:8});w.topple();go({},900);let d=0;while(d<=${n}){const t=w.pieces.filter(q=>!q.fixed&&q.y+q.reach<at.y+1.6&&q.x>at.x-4&&q.x<at.x+5).sort((p,q)=>p.z-q.z)[0];if(!t)break;Object.assign(b,{x:t.x,z:t.z-6.2,heading:0,swing:0,boom:.9,stick:1.75,bucket:.45});go({},20);const m=g.hammerArm;m.reset();for(let i=0;i<600&&w.pieces.includes(t);i++){g.site.step(${STILL},undefined,m.command(g.site,{x:t.x,y:t.y,z:t.z,truck:false},i>50,new Set()));if(d===${n}&&b.crack>.6)break}d++}}`;
const ROCK = (steps, more = '') => `{g.menu.host.play('breaker');const s=Object.assign(g.site.breaker,{x:14,z:10,heading:.96}),I={stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0,hit:0},go=(c,n)=>{for(let i=0;i<n;i++)g.site.step(${STILL},undefined,{...I,...c})};go({drive:1},230);go({},30);for(let k=0;k<${steps};k++){go({hit:1},105);if(k<${steps}-1){go({boom:1},22);go({swing:k%2?.0:-1,stick:k%2?1:0},24);go({boom:-1},14)}}go({hit:1},40);${more}}`;
// 吊車:直接擺好吊臂並掛上第 i 件;more 為再迴轉、伸長的程度
const LIFT = (i, more) => `{g.menu.host.play('crane');const s=g.site.crane,c=g.site.yard.items[${i}],go=(o,n)=>{for(let k=0;k<n;k++)g.site.step(${STILL},undefined,undefined,{drive:0,steer:0,swing:0,extend:0,boom:0,hoist:0,spin:0,hook:0,brake:true,...o})};Object.assign(c,{x:1.5,z:-10,heading:1.57,y:2.1});g.site.yard.load(g.site.yard.items);const T=s.heading;const r=11.6;s.boom=Math.acos(8.6/r);s.extend=r;s.rope=9.4;s.hookX=1.5;s.hookZ=-10;s.hookY=3.4;s.held=${i};s.sling=1.1;go({hoist:1},90);${more ? `go({swing:.8},${more * 60});go({extend:1},${more * 60});go({},400)` : 'go({},300)'}}`;
// 破壞球:依序拉、放鋼球,times 次;每次換一點方向
const BALL = (moves, times = 1) => `{g.menu.host.play('wrecker');for(let k=0;k<${times};k++)for(const [pull,n] of ${JSON.stringify(moves)})for(let i=0;i<n;i++)g.site.step(${STILL},undefined,undefined,undefined,{drive:0,turn:0,swing:${times > 1 ? '(k%2?.5:-.5)' : 0},boom:0,hoist:k?.3:0,pull});}`;
const WATER = (steps) => `{g.menu.host.play('tanker');const s=g.site.tanker;Object.assign(s,{x:1,z:-13,heading:0,spraying:true,flow:1});g.site.excavator.x=-9;g.site.loader.x=-20;for(let i=0;i<${steps};i++)g.site.step(${STILL},{drive:.55,steer:0,spray:1});}`;
const DRY = (gone) => WATER(330) + `g.site.tanker.spraying=false;g.site.terrain.dried+=${gone};` + zoom([8, 7, -18], [0, 0, -8], 50);
const CLOSE = {
  // 都市近看:望遠鏡頭,從工地裡看向各面最近的樓;cityRoad 站在圍籬上方看街道
  cityN: zoom([0, 8, 0], [18, 14, 130]), cityS: zoom([0, 8, 0], [-28, 14, -130]), cityE: zoom([0, 8, 0], [130, 14, -30]), cityW: zoom([0, 8, 0], [-130, 14, 28]),
  cityShop: zoom([-46, 5, 70], [-46, 2.5, 113], 26), cityWall: zoom([-60, 14, 40], [-113, 12, 28], 26),
  cityRoad: zoom([20, 15, 40], [-10, 0, 96], 45), cityWalk: zoom([-30, 9, 62], [-46, 2, 104], 38),
  exSide: near('excavator', [10, 2.6, 4], [0, 2.1, 1.8]), exCab: near('excavator', [3.6, 2.6, 3], [0.6, 2.1, 0.3]), exArm: near('excavator', [3, 6, 5.5], [0, 4.8, 4]),
  exBucket: near('excavator', [2.2, 2.6, 3.2], [0, 1.5, 6]), exRear: near('excavator', [3.4, 3, -5], [0, 1.9, -1.6]), exTrack: near('excavator', [3.6, 1, 2.6], [0, 0.7, 0]),
  dzSide: near('dozer', [6, 2.4, 3.4], [0, 1.2, 0.6]), dzFront: near('dozer', [-3, 2.2, 6.4], [0, 1, 1.4]), dzRear: near('dozer', [-3.6, 3, -4.6], [0, 1.2, -0.2]), dzCab: near('dozer', [2.6, 2.7, 1.6], [0, 1.8, 0.2]),
  rlSide: near('roller', [6, 2.4, 3.2], [0, 1, 0]), rlFront: near('roller', [-3, 2.2, 5.8], [0, 0.9, 0.8]), rlRear: near('roller', [-3.4, 2.8, -5.4], [0, 1.2, -0.8]), rlCab: near('roller', [2.7, 2.5, 1.7], [0, 1.6, -0.4]),
  grSide: near('grader', [7.5, 2.6, 2.2], [0, 1.1, -0.5]), grFront: near('grader', [-4, 2.4, 6.4], [0, 1, 0.6]), grRear: near('grader', [-4.2, 3, -7], [0, 1.2, -1]), grBlade: near('grader', [3.6, 1.6, 2.4], [0, 0.6, 0.2]), grCab: near('grader', [3, 2.8, 1.4], [0, 1.9, -1.2]),
  grTurn: `g.site.grader.steer=.6;g.site.grader.lift=0;g.site.grader.angle=.55;` + near('grader', [4.5, 5, 6], [0, 0.8, 0]),
  grBefore: `{const T=g.site.terrain,s=g.site.grader;let r=7;const R=()=>(r=(r*16807)%2147483647)/2147483647;for(let i=0;i<420;i++)T.deposit(12.5+R()*7,-4+R()*20,.08,.5,1);const go=(d,n)=>{for(let i=0;i<n;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,undefined,{drive:d,steer:0,blade:0,angle:0})};Object.assign(s,{x:16,z:-9});go(0,60)}` + `g.site.truck.x=40;g.rig.update=()=>{const c=g.rig.camera;c.position.set(23,6,-13);c.lookAt(16,0,3)};`,
  grAfter: `{const T=g.site.terrain,s=g.site.grader;let r=7;const R=()=>(r=(r*16807)%2147483647)/2147483647;for(let i=0;i<420;i++)T.deposit(12.5+R()*7,-4+R()*20,.08,.5,1);const go=(d,n)=>{for(let i=0;i<n;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,undefined,{drive:d,steer:0,blade:0,angle:0})};for(let k=0;k<4;k++){Object.assign(s,{x:16,z:-10,heading:0,lift:0});go(1,k<3?800:560)}}` + `g.site.truck.x=40;g.rig.update=()=>{const c=g.rig.camera;c.position.set(23,6,-13);c.lookAt(16,0,3)};`,
  grWork: `{const T=g.site.terrain,s=g.site.grader;for(let i=0;i<420;i++)T.deposit(14+Math.random()*7,-4+Math.random()*22,.08,.5,1);Object.assign(s,{x:17,z:-10,heading:0,lift:0});for(let i=0;i<440;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,undefined,{drive:1,steer:0,blade:0,angle:0})}` + near('grader', [6, 5.5, -7], [0, 0.3, 1]),
  wtSide: near('tanker', [8, 2.6, 3], [0, 1.3, 0]), wtFront: near('tanker', [-4.2, 2.4, 8], [0, 1.2, 1]), wtRear: near('tanker', [4.2, 3.2, -8], [0, 1.4, -1.5]), wtTop: near('tanker', [3.4, 5.6, -3.4], [0, 2, -0.8]), wtRight: near('tanker', [-6.4, 1.8, -2.6], [0, 1, -0.6]),
  hmHose: zoom([22.4, 2.9, 11.6], [21, 2.35, 9.5], 36), hmHose2: zoom([19.4, 2.9, 11.6], [21, 2.35, 9.5], 36),
  hmPit: `{const T=g.site.terrain;for(let k=0;k<9;k++)for(let a=0;a<4;a+=.5)for(let b=0;b<4;b+=.5){T.shatter(19+a,17+b,.5,.3);for(let i=0;i<T.loose.length;i++)if(T.loose[i]>.02&&k%3==2){T.loose[i]=0;T.touch(i)}}}` + zoom([17, 5.5, 13.5], [21.4, 0, 20], 45),
  hmSide: near('breaker', [9, 3, -5], [2, 2, 3]), hmFront: near('breaker', [10, 3.4, 11], [2.4, 2, 2.8]), hmTool: zoom([24.6, 2.4, 11], [21, 1.7, 9.3], 45), hmRear: near('breaker', [-6, 4, -7], [0, 1.6, 0]),
  hmRock: zoom([10, 6, 5], [21, 1, 19], 42), hmRockTop: zoom([21, 26, 8], [21, 1, 19], 42), hmRockNear: zoom([14.5, 2.6, 13], [19, 0.8, 17.5], 45),
  hmWork: ROCK(1) + zoom([11, 4.5, 19], [19, 1.6, 17], 48), hmDone: ROCK(7) + zoom([13, 5, 22], [20.5, 1, 19], 48), hmHole: ROCK(7, 'go({boom:1},60);') + zoom([15, 6.5, 22], [21, 0.6, 19], 40),
  // 吊車:crLift 吊著水管,crWork 吊臂伸長吊著鋼梁
  crSide: near('crane', [11, 3.4, 2], [0, 2.6, 0.5]), crFront: near('crane', [6.5, 3, 9], [0, 2.6, 0.5]), crRear: near('crane', [-6, 4.4, -8], [0, 2, 0]), crCab: near('crane', [4.4, 3.4, 4], [0.4, 2.3, 0]), crRight: near('crane', [-8, 3, 3], [0, 2.2, 0]),
  crHook: LIFT(4, 0) + `{const s=g.site.crane;` + 'g.rig.update=()=>{const c=g.rig.camera;c.position.set(s.hookX+4.5,s.hookY+.2,s.hookZ-3);c.lookAt(s.hookX,s.hookY-.9,s.hookZ)}}',
  crPile: zoom([-3, 3.2, -12.5], [2, 0.5, -8.4], 45), crBeam: zoom([-8, 2.2, -14], [-3.5, 0.3, -17.8], 40), crLift: LIFT(4, 1) + zoom([16, 5, -26], [2, 4, -11], 50), crWork: LIFT(7, 2) + zoom([20, 6, -28], [0, 5, -15], 55), crTip: LIFT(4, 1) + `{const s=g.site.crane;` + 'g.rig.update=()=>{const c=g.rig.camera;c.position.set(s.hookX+3,s.hookY+s.rope+.6,s.hookZ+2);c.lookAt(s.hookX,s.hookY+s.rope-.2,s.hookZ-.5)}}',
  // 破壞球:wkHit 為第 n 步的瞬間;wkDone 為拆了一陣子
  wkSide: near('wrecker', [-14.7, 5, 1.5], [0, 5, 0]), wkFront: near('wrecker', [4.2, 3, 8.1], [0, 2.6, 0]), wkRear: near('wrecker', [-1.1, 4.4, -8.9], [0, 2, 0]), wkCab: near('wrecker', [0.7, 3.4, 6.3], [0, 2.2, 0]), wkBall: zoom([-30.7, 3, 24.5], [-24.1, 2.6, 24.5], 40),
  wkWall: zoom([-31, 4, 18.7], [-23, 3, 26.0], 45), wkWallNear: zoom([-25.6, 3, 21.2], [-23, 2.6, 26.0], 45), wkWallFar: zoom([-3.2, 7, 27.7], [-23.4, 3, 24.4], 45),
  wkHit: BALL([[1, 170], [0, 75]]) + zoom([-31.8, 4, 19.3], [-23, 3, 26.0], 45), wkDone: BALL([[1, 170], [0, 200], [1, 170], [0, 200]], 3) + zoom([-31.8, 5, 19.3], [-23, 2, 26.0], 45), wkDoneNear: zoom([-23.3, 3, 35.3], [-22.7, 1.2, 26.4], 45),
  // cy 開頭:拆除循環
  cyCrack: CRACK(0) + zoom([-31, 4, 14], [-23, 1.2, 23], 50), cyRubble: CRACK(12) + zoom([-31, 4, 14], [-23, 1, 24], 50), cyNear: zoom([-27, 2.2, 19], [-23, .3, 25], 50),
  bdFront: zoom([-34, 5, 15], [-23, 3, 29], 50), bdBack: zoom([-11, 7, 42], [-23, 2.6, 29], 50), bdIn: zoom([-24.6, 1.7, 24.5], [-22, 2.4, 31], 60), bdTop: zoom([-33, 13, 17], [-23, 3, 29], 50),
  bdFall: `g.site.wall.topple();for(let i=0;i<75;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60);` + zoom([-34, 5, 15], [-23, 3, 29], 50), bdDown: `for(let i=0;i<900;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60);` + zoom([-34, 5, 15], [-23, 1.5, 29], 50), bdDownNear: zoom([-30, 3, 23], [-24, .6, 28], 50),
  // 灑水中:先灑出一段濕地,再停在原地噴
  wtSpray: WATER(200) + near('tanker', [6.5, 3.4, -9.5], [0, 0.9, -3.6]), wtWet: WATER(330) + near('tanker', [9, 9, -20], [-1, 0, -7]), wtLow: WATER(330) + near('tanker', [-3, 1.5, -11], [0, 0.8, -3]),
  // 變乾:剛灑完、剩一半、剩兩成;車停在畫面外
  wtDry0: DRY(0), wtDry5: DRY(0.45), wtDry8: DRY(0.75),
  rlDrum: near('roller', [2.6, 1.3, 3.6], [0, 0.7, 1.3]), rlTurn: `g.site.roller.steer=.58;` + near('roller', [4, 5, 5], [0, 0.8, 0]),
  // 鬆土鋪成長條,右半壓過幾趟
  rlWork: `{const T=g.site.terrain,s=g.site.roller;for(let i=0;i<320;i++)T.deposit(18+Math.random()*5,-20+Math.random()*16,.08,.5,1);Object.assign(s,{x:19.4,z:-24,heading:0,shaking:true});const go=()=>{for(let k=0;k<4;k++){for(let i=0;i<900;i++)g.site.step({stick:0,swing:0,boom:0,bucket:0,drive:0,turn:0},1/60,undefined,undefined,undefined,{drive:k%2?-1:1,steer:0,shake:1})}s.z=-25;s.vel.drive=0};go();}` + near('roller', [1.5, 4.2, 20], [1.6, 0, 8]),
  ldSide: near('loader', [7, 2.4, 3], [0, 1.2, 0.6]), ldFront: near('loader', [-3.4, 2.6, 7], [0, 1.1, 2]), ldRear: near('loader', [-4, 3, -6], [0, 1.4, -1]), ldCab: near('loader', [3, 2.4, 1.4], [0, 1.6, -0.2]),
  tkSide: near('truck', [8.5, 2.6, 4], [0, 1.4, 0.3]), tkFront: near('truck', [-3.4, 2.4, 8], [0, 1.5, 2]), tkRear: near('truck', [-5, 3.4, -7], [0, 1.4, -1]), tkCab: near('truck', [3.6, 2.4, 5.4], [0, 1.6, 2.8]),
};
// 駕駛艙視角:yaw、pitch 為視線方向,keys 為按住的鍵(看操作桿的動作)
const cabin = (yaw, pitch, keys = '', more = '') => `delete g.rig.update;if(g.rig.mode!=='cab')for(const t of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(t,{code:'KeyC'}));g.rig.cabYaw=${yaw};g.rig.cabPitch=${pitch};g.rig.cabFov=68;g.devices.keys.clear();for(const k of ${JSON.stringify(keys.split(' ').filter(Boolean))})g.devices.keys.add(k);${more}`;
Object.assign(CLOSE, {
  inFront: cabin(0, 0.25), inDown: cabin(0, 0.62), inWork: cabin(-0.1, 0.45, 'KeyS KeyA KeyK KeyJ'), inTravel: cabin(0, 0.6, 'ShiftLeft KeyW'),
  inSun: cabin(0, 0.1, '', `const e=g.site.excavator;e.swing=Math.PI-e.heading-2.2;`), inSlope: cabin(0, 0.35, '', `const T=g.site.terrain,e=g.site.excavator;e.swing=0;e.heading=0;for(let x=-4;x<=4;x+=.25)for(let z=-4;z<=4;z+=.25)T.cut(e.x+x,e.z+z,T.heightAt(e.x+x,e.z+z)-(x+4)*.25);`),
  inDig: cabin(-0.12, 0.42, 'KeyS', `const e=g.site.excavator;Object.assign(e,{swing:0,heading:0,boom:-.05,stick:1.35,bucket:.5,load:.9,mix:1});`),
  inBoot: cabin(0.45, 0.85, 'KeyS KeyA KeyI KeyJ', 'g.rig.cabFov=50;'), inHigh: cabin(-0.55, 0.15, '', `g.rig.cabFov=45;Object.assign(g.site.excavator,{boom:1.04,stick:.1,bucket:-.3});`),
  inRight: cabin(-0.75, 0.3), inLeft: cabin(0.9, 0.2), inBack: cabin(2.3, 0.15), inScreen: cabin(-0.45, 0.42, '', 'g.rig.cabFov=35;'),
});
// 其他三台的駕駛艙:先按數字鍵換車
const ride = (digit, yaw, pitch, keys = '', more = '') => `for(const t of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(t,{code:'Digit${digit}'}));` + cabin(yaw, pitch, keys, more);
for (const name of Object.keys(CLOSE)) if (/^in[A-Z]/.test(name)) CLOSE[name] = `for(const t of ['keydown','keyup'])window.dispatchEvent(new KeyboardEvent(t,{code:'Digit1'}));` + CLOSE[name];
Object.assign(CLOSE, {
  tkIn: ride(2, 0, 0.25), tkDown: ride(2, -0.1, 0.75), tkTurn: ride(2, 0, 0.45, 'KeyW KeyA'), tkBed: ride(2, -0.4, 0.6, 'KeyK', 'g.site.truck.load=8;'), tkRight: ride(2, -0.9, 0.25), tkLeft: ride(2, 1.1, 0.2), tkBack: ride(2, 2.6, 0.1), tkScreen: ride(2, -0.75, 0.5, '', 'g.rig.cabFov=35;'),
  wtIn: ride(7, 0, 0.25), wtAct: ride(7, 0, 0.45, 'KeyW KeyA KeyI'), wtBack: ride(7, 2.6, 0.1), wtScreen: ride(7, -0.75, 0.5, 'KeyI', 'g.rig.cabFov=35;'),
  crIn: ride(9, 0, 0.1), crAct: ride(9, 0, 0.35, 'KeyW KeyJ'), crDrive: ride(9, 0, 0.55, 'ShiftLeft KeyW KeyA'), crUp: ride(9, 0.15, -0.6), crBack: ride(9, 2.6, 0.1), crScreen: ride(9, -0.75, 0.2, 'KeyK', 'g.rig.cabFov=35;'),
  hmIn: ride(8, 0, 0.25), hmAct: ride(8, 0, 0.35, 'Space KeyI'), hmScreen: ride(8, -0.75, 0.2, 'Space', 'g.rig.cabFov=35;'),
  wkIn: ride(0, 0, 0.1), wkAct: ride(0, 0, 0.35, 'Space KeyJ'), wkUp: ride(0, 0.1, -0.5), wkScreen: ride(0, -0.75, 0.2, 'Space', 'g.rig.cabFov=35;'),
  dzIn: ride(3, 0, 0.25), dzDown: ride(3, 0, 0.8), dzPush: ride(3, 0, 0.45, 'KeyW KeyI'), dzRight: ride(3, -0.75, 0.25), dzLeft: ride(3, 1, 0.2), dzBack: ride(3, 2.4, 0.15), grIn: ride(6, 0, 0.25), grDown: ride(6, 0, 0.8), grAct: ride(6, 0, 0.5, 'KeyW KeyA KeyI'), grRight: ride(6, -0.75, 0.25), grLeft: ride(6, 1, 0.2), grBack: ride(6, 2.4, 0.15), rlIn: ride(5, 0, 0.25), rlDown: ride(5, 0, 0.8), rlShake: ride(5, 0, 0.5, 'KeyW KeyA KeyI'), rlRight: ride(5, -0.75, 0.25), rlLeft: ride(5, 1, 0.2), rlBack: ride(5, 2.4, 0.15), rlScreen: ride(5, -0.75, 0.2, 'KeyI KeyW', 'g.rig.cabFov=35;'),
  dzScreen: ride(3, -0.75, 0.2, '', 'g.rig.cabFov=35;'),
  ldIn: ride(4, 0, 0.25), ldDown: ride(4, 0, 0.8), ldTurn: ride(4, 0, 0.45, 'KeyW KeyD KeyK KeyJ'), ldRight: ride(4, -0.75, 0.25), ldLeft: ride(4, 1, 0.2), ldBack: ride(4, 2.4, 0.15), ldScreen: ride(4, -0.75, 0.2, '', 'g.rig.cabFov=35;'),
});
// 斗內的土近看:full 為載量比例、mix 為土質(0 沙、1 土、2 碎石)
const scoopful = (fill, mix, tip = 0) => `import('/src/sim/excavator.ts').then(({armPose})=>{const e=g.site.excavator,P=g.tuning.target;Object.assign(e,{swing:0,boom:.35,stick:1.1,load:${fill}*P.dig.capacity,mix:${mix}});let best=9;for(let v=-.5;v<2.36;v+=.01){e.bucket=v;const d=Math.abs(1+Math.cos(armPose(e,P.excavator).bucketAngle));if(d<best){best=d;e.want=v}}e.bucket=e.want-(${tip});delete e.want;g.site.truck.x=20;g.rig.update=()=>{const b=armPose(e,P.excavator).bucketPivot,c=g.rig.camera;c.position.set(e.x+1.5,e.y+b.y+1.25,e.z+b.r-2.4);c.lookAt(e.x+.1,e.y+b.y-.2,e.z+b.r-.6);c.fov=40;c.updateProjectionMatrix()}});`;
Object.assign(CLOSE, {
  soilFull: scoopful(1, 1), soilHalf: scoopful(0.45, 1), soilLow: scoopful(0.15, 1), soilSand: scoopful(1, 0), soilStone: scoopful(1, 2), soilTip: scoopful(0.7, 1, 0.7), soilCurl: scoopful(0.7, 1, -0.6),
  soilLoader: `Object.assign(g.site.loader,{arm:.1,tilt:.6,load:2,mix:1});` + near('loader', [2.2, 3.4, 5.6], [0, 1.2, 2.9]), soilTruckLow: `Object.assign(g.site.truck,{x:7.5,load:2,mix:1,bed:0});` + near('truck', [4, 5.2, -5], [0, 2, -1.2]), soilTruckUp: `Object.assign(g.site.truck,{x:7.5,load:6,mix:1,bed:.45});` + near('truck', [4, 5.6, -7], [0, 2, -2.2]), soilTruck: `Object.assign(g.site.truck,{x:7.5,load:6,mix:1});` + near('truck', [4, 5.2, -5], [0, 2, -1.2]),
});
// 夜間工作燈:ntTruck 等,換到那一台再從側前方看;配合查詢字串 time=night
for (const v of ['excavator', 'truck', 'dozer', 'loader', 'roller', 'grader', 'tanker', 'breaker', 'crane', 'wrecker']) CLOSE[`nt${v[0].toUpperCase()}${v.slice(1)}`] = `g.menu.host.play('${v}');delete g.rig.update;` + look(2.2, 0.35, 15);
// 白天換到夜晚再換回來,應與一開始就是白天相同;backNight 為從白天換成夜晚
CLOSE.backDay = `const m=[];for(const t of ['night','dusk','day']){const a=performance.now();await g.setTime(t);m.push(Math.round(performance.now()-a))}console.warn('換時段毫秒 '+m);` + look(0.6, 0.6, 40);
CLOSE.backNight = `await g.setTime('night');` + look(0.6, 0.6, 40);
for (const name of only.split(',')) if (CLOSE[name]) VIEWS[name] = CLOSE[name];
// 最吃力的情況:不停整車卸土又起大風;會印出流暢度。只在指名 heavy 時執行
if (only.split(',').includes('heavy')) VIEWS.heavy = `if(g.wind){g.wind.update=()=>{};g.wind.gust=1;g.wind.speed=3}g.rig.update=()=>{const t=g.site.truck,r=g.rig;r.camera.position.set(t.x+4,t.y+2.2,t.z-8);r.camera.lookAt(t.x,t.y+1,t.z-3.5)};const t=g.site.truck,e=g.site.excavator;window.__f=[];let l=performance.now();(function f(){const n=performance.now();__f.push(n-l);l=n;requestAnimationFrame(f)})();setInterval(()=>{if(t.load<.5)t.load=10;t.bed=.8;e.load=1;e.bucket=-.4},50);`;
const server = await alive() ? null : spawn('npx', ['vite', '--port', String(WEB), '--strictPort'], { stdio: 'ignore', detached: true });
const dir = mkdtempSync(join(tmpdir(), 'excavator-shots-'));
let child;
try {
  for (let i = 0; i < 50 && !await alive(); i++) await sleep(200);
  child = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP}`, `--user-data-dir=${dir}`, '--no-first-run', '--window-size=1600,1000', `--force-device-scale-factor=${process.env.DPR ?? 1}`,
    '--use-angle=metal', '--enable-unsafe-webgpu', '--mute-audio', ...(process.env.STILL ? ['--force-prefers-reduced-motion'] : []), `http://localhost:${WEB}/?play&${query}`], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    await sleep(200);
    page = await fetch(`http://127.0.0.1:${CDP}/json`).then((r) => r.json()).then((l) => l.find((t) => t.url.includes(String(WEB)))).catch(() => null);
  }
  if (!page) throw new Error('Chrome 沒有啟動');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const waiting = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { waiting.get(m.id)?.(m.result ?? m); waiting.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') console.error('頁面錯誤', m.params.exceptionDetails.exception?.description);
    else if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) console.error('主控台', m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 1500));
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++id, resolve); setTimeout(() => reject(new Error(`${method} 逾時`)), 60000).unref(); ws.send(JSON.stringify({ id, method, params })); });
  await call('Runtime.enable');
  const run = async (expression) => {
    const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result?.value;
  };
  let ok = false;
  for (let i = 0; i < 100 && !ok; i++) { await sleep(200); ok = await run('!!window.__game'); }
  if (!ok) throw new Error('遊戲沒有啟動');
  mkdirSync(out, { recursive: true });
  for (const [name, js] of Object.entries(VIEWS)) {
    if (only && !only.split(',').includes(name)) continue;
    await run(`(async()=>{const g=window.__game;${js}})()`);
    await sleep({ drive: 2500, pour: 900, tip: 1300, wind: 4500, heavy: 6000 }[name] ?? 700);
    if (name === 'heavy') console.log('平均 fps', await run(`{const f=__f.slice(60);Math.round(10000*f.length/f.reduce((a,b)=>a+b))/10}`));
    // WebGPU 頁面用 Page.captureScreenshot 會卡住,改在畫完的當下直接讀畫布
    const url = await run(`new Promise((ok)=>{const r=window.__game.renderer,draw=r.render;r.render=function(...a){const inner=r.getRenderTarget();draw.apply(r,a);if(inner)return;r.render=draw;const c=r.domElement,d=document.createElement('canvas');d.width=c.width;d.height=c.height;d.getContext('2d').drawImage(c,0,0);ok(d.toDataURL('image/jpeg',.85));};})`);
    writeFileSync(join(out, `${name}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
  }
  console.log(`已存到 ${out}`);
  ws.close();
} finally {
  if (child) { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; }
  if (server && server.exitCode === null) process.kill(-server.pid);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
