const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),path=require('node:path');
const repo=path.resolve(__dirname,'../../..');
const {chromium}=require('playwright');
const {createInstrumenter}=require('istanbul-lib-instrument');
const {createCoverageMap}=require('istanbul-lib-coverage');
const esbuild=require('esbuild');
const makeBundle=()=>{
  const ins=createInstrumenter({esModules:true,coverageGlobalScope:'globalThis',coverageGlobalScopeFunc:false,parserPlugins:['typescript']});
  const marker='  try {\n    setupRenderer(); setupScene(); bindTouchControls();';
  const original=fs.readFileSync(path.join(repo,'game.ts'),'utf8');
  assert.equal(original.split(marker).length,2);
  const contents=ins.instrumentSync(original,'game.ts');
  // Set up only a few world states; all progression and controls go through
  // real UI events. Inject this after instrumentation so the fixture is not counted.
  const seam=`  Object.assign(globalThis, { wildsFixture:{
    place(kind:string, index = 0) {
      const point = kind === 'shrine' ? shrinePoint : kind === 'enemy' ? enemies[index] : relics[index];
      player.position.set(point.x, terrainHeight(point.x, point.z), point.z); return point.title;
    },
    state() {return { health, stamina, enemyCount: enemies.length, hp: enemies[0]?.hp, x:player.position.x, z:player.position.z, strikeCooldown, frames:gameSeconds};},
    prepareStrike() {
      const e=enemies[0]; e.x=player.position.x; e.z=player.position.z-1.5;
      e.hp=1; player.rotation.y=0; strikeCooldown=0; playerInvulnerable=1;
    },
    armRecover() { health=1; playerInvulnerable=0; enemies[0].attackTimer=0; },
    checkCollision() {
      const edge = new THREE.Object3D();
      edge.position.set(149, 0, 0);
      moveOnGround(edge, 1, 0, .58);
      const southEdge = new THREE.Object3D();
      southEdge.position.set(0, 0, 149);
      moveOnGround(southEdge, 0, 1, .58);
      const {x,z} = obstructions[0];
      return {
        east: edge.position.x, south: southEdge.position.z,
        obstacleBlocks: moveBlocked(x, z), roadIncludesEndpoint: isNearRoad(road[0].x, road[0].z),
        lakeIsWater: inWater(lakes[0].x, lakes[0].z),
        seedMatchesZero: seeded(x,z) === seeded(x,z,0)
      };
    },
    audioState() { return audio?.context.state ?? null; },
    suspendAudio() { return audio?.context.suspend(); },
    hasRendered() { return renderer.info.render.frame > 0; },
    limitRendering() {
      // Initial render stays real; input scenarios should not depend on software GPU speed.
      renderer.render = () => {};
    }
  }});
`;
  const injection=contents.lastIndexOf('setupRenderer();');
  assert.ok(injection > 0);
  // Insert before setup without measuring the fixture branches.
  const beforeTry=contents.lastIndexOf('try{',injection);
  assert.ok(beforeTry > 0);
  const staged=contents.slice(0,beforeTry)+seam+contents.slice(beforeTry);
  const bundle=esbuild.buildSync({stdin:{contents:staged,sourcefile:'game.ts',resolveDir:repo,loader:'ts'},bundle:true,format:'iife',globalName:'WildsGame',write:false});
  return {source:bundle.outputFiles[0].contents,zero:ins.lastFileCoverage()};
};
async function run(){
 const {source,zero}=makeBundle();
 const assets={'/':['text/html','index.html'],'/style.css':['text/css','style.css'],'/game.bundle.js':['text/javascript',null]};
 const server=http.createServer((req,res)=>{
   const asset=assets[new URL(req.url,'http://127.0.0.1').pathname];
   if(!asset){res.writeHead(req.url==='/favicon.ico'?204:404).end();return}
   res.writeHead(200,{'Content-Type':asset[0]}).end(asset[1]?fs.readFileSync(path.join(repo,asset[1])):source);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); let browser;
 try{
  const url='http://127.0.0.1:'+server.address().port;
  browser=await chromium.launch({chromiumSandbox:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1000,height:700}});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.fulfill({status:204}));
  await page.goto(url);
  await page.waitForFunction(()=>wildsFixture.hasRendered());
  await page.evaluate(()=>wildsFixture.limitRendering());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pause-overlay').isVisible(),false);
  await page.locator('#start-button').click();
  await page.locator('#hud').waitFor({state:'visible'});
  assert.match(await page.locator('#relic-count').innerText(),/0 \/ 3/);
  assert.deepEqual(await page.evaluate(()=>wildsFixture.checkCollision()),{east:149,south:149,obstacleBlocks:true,roadIncludesEndpoint:true,lakeIsWater:true,seedMatchesZero:true});
  await page.waitForFunction(()=>wildsFixture.audioState()==='running');
  await page.evaluate(()=>wildsFixture.suspendAudio());
  assert.equal(await page.evaluate(()=>wildsFixture.audioState()),'suspended');
  // Re-enter the start handler; an existing, suspended context should resume.
  await page.locator('#start-button').dispatchEvent('click');
  await page.waitForFunction(()=>wildsFixture.audioState()==='running');
  await page.locator('#start-button').dispatchEvent('click');
  assert.equal(await page.evaluate(()=>wildsFixture.audioState()),'running');
  await page.keyboard.press('Escape');
  await page.locator('#pause-overlay').waitFor({state:'visible'});
  await page.locator('#resume-button').click();
  await page.locator('#pause-overlay').waitFor({state:'hidden'});
  await page.keyboard.press('m');
  await page.locator('#map-card').waitFor({state:'hidden'});
  await page.keyboard.press('m');
  await page.locator('#map-card').waitFor({state:'visible'});
  const coords=page.locator('#map-coords');
  await page.waitForFunction(()=>document.querySelector('#map-coords').textContent !== '—');
  const before=await coords.innerText();
  await page.keyboard.down('w');
  try{await page.waitForFunction(old=>document.querySelector('#map-coords').textContent !== old,before,{timeout:8000});}
  finally{await page.keyboard.up('w');}
  const state=()=>page.evaluate(()=>wildsFixture.state());
  await page.keyboard.down('Shift');
  await page.keyboard.down('ArrowRight');
  try { await page.waitForFunction(()=>wildsFixture.state().stamina<99); }
  finally { await page.keyboard.up('ArrowRight'); await page.keyboard.up('Shift'); }
  for(const key of ['ArrowLeft','ArrowDown','ArrowUp']){
    const frame=(await state()).frames;
    await page.keyboard.down(key);
    try { await page.waitForFunction(t=>wildsFixture.state().frames>t,frame); }
    finally {await page.keyboard.up(key);}
  }
  await page.keyboard.down('w');
  await page.keyboard.press('Space');
  const swinging=await state();
  assert.ok(swinging.strikeCooldown>.38);
  await page.waitForFunction(t=>wildsFixture.state().frames>t,swinging.frames);
  await page.evaluate(()=>window.dispatchEvent(new Event('blur')));
  const blurred=await state();
  try {
    await page.waitForFunction(t=>wildsFixture.state().frames>t+0.1,blurred.frames);
    const afterBlur=await state();
    assert.equal(afterBlur.x,blurred.x);
    assert.equal(afterBlur.z,blurred.z);
  } finally { await page.keyboard.up('w'); }
  await page.keyboard.press('e');
  await page.mouse.click(400,400,{button:'right'});
  await page.mouse.move(400,400); await page.mouse.down();
  await page.mouse.move(415,422); await page.mouse.up();
  await page.evaluate(()=>wildsFixture.prepareStrike());
  const enemies=(await state()).enemyCount;
  await page.mouse.click(400,400);
  await page.waitForFunction(n=>wildsFixture.state().enemyCount===n-1,enemies);
  await page.keyboard.press('Space');
  await page.keyboard.press('m');
  await page.locator('#map-card').waitFor({state:'hidden'});
  await page.keyboard.press('m');
  await page.locator('#map-card').waitFor({state:'visible'});
  const place=async (kind,index)=>page.evaluate(([k,i])=>wildsFixture.place(k,i),[kind,index]);
  await place('shrine',0);
  await page.waitForFunction(()=>document.querySelector('#interaction-copy').textContent==='The shrine is still sleeping');
  await page.keyboard.press('e');
  assert.match(await page.locator('#toast').innerText(),/THREE LOST LIGHTS/);
  for(let i=0;i<3;i++){
    const title=await place('relic',i);
    await page.waitForFunction(title=>!document.querySelector('#interaction-prompt').hidden && document.querySelector('#interaction-copy').textContent==='Gather '+title,title);
    await page.keyboard.press('e');
    assert.equal(await page.locator('#relic-count').innerText(),(i+1)+' / 3');
  }
  assert.equal(await page.locator('#quest-title').innerText(),'Return to the Shrine');
  await place('shrine',0);
  await page.waitForFunction(()=>document.querySelector('#interaction-copy').textContent==='Enter the awakened shrine');
  await page.keyboard.press('e');
  await page.locator('#ending-overlay').waitFor({state:'visible'});
  await page.locator('#again-button').click();
  assert.equal(await page.locator('#relic-count').innerText(),'0 / 3');
  assert.equal(await page.locator('#quest-title').innerText(),'The Sleeping Shrine');
  await place('enemy',0);
  await page.waitForFunction(()=>wildsFixture.state().health<5);
  await page.evaluate(()=>wildsFixture.armRecover());
  await page.waitForFunction(()=>wildsFixture.state().health===5,null,{timeout:8000});
  assert.match(await page.locator('#toast').innerText(),/CATCH YOUR BREATH/);
  await page.setViewportSize({width:700,height:650});
  await page.locator('#map-card').waitFor({state:'hidden'});
  await page.waitForFunction(()=>document.querySelector('#world').width===innerWidth);
  await page.locator('#mobile-controls').waitFor({state:'visible'});
  const dispatchTouch=async (selector,type)=>page.locator(selector).dispatchEvent(type,{
    pointerId:42,pointerType:'touch',bubbles:true,cancelable:true
  });
  // An untrusted pointer ID cannot be captured by Chromium. Provide the capture
  // method only in this fixture, so the handlers can exercise their normal path.
  await page.evaluate(()=> {
    document.querySelectorAll('[data-move], #mobile-run').forEach(button=>{
      button.setPointerCapture=()=>{};
    });
  });
  const moveButton='[data-move="up"]', runButton='#mobile-run';
  await page.evaluate(()=>wildsFixture.place('relic',0));
  const touchStart=await state();
  await dispatchTouch(runButton,'pointerdown');
  await dispatchTouch(moveButton,'pointerdown');
  await page.waitForFunction(({x,z,stamina})=>{
    const next=wildsFixture.state();
    return Math.hypot(next.x-x,next.z-z)>0.2 && next.stamina<stamina;
  },touchStart);
  await dispatchTouch(moveButton,'pointercancel');
  await dispatchTouch(runButton,'lostpointercapture');
  const stopped=await state();
  await page.waitForFunction(t=>wildsFixture.state().frames>t+0.1,stopped.frames);
  const afterStop=await state();
  assert.equal(afterStop.x,stopped.x);
  assert.equal(afterStop.z,stopped.z);
  await page.evaluate(()=>wildsFixture.prepareStrike());
  const touchEnemies=(await state()).enemyCount;
  await dispatchTouch('#mobile-attack','pointerdown');
  await page.waitForFunction(n=>wildsFixture.state().enemyCount===n-1,touchEnemies);
  const title=await place('relic',0);
  await page.waitForFunction(title=>document.querySelector('#interaction-copy').textContent==='Gather '+title,title);
  await page.locator('#mobile-use').evaluate(button=>{
    // Two events before the next frame exercise the duplicate pickup guard.
    button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
    button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
  });
  assert.equal(await page.locator('#relic-count').innerText(),'1 / 3');
  await page.waitForFunction(()=>!document.querySelector('#toast').classList.contains('show'));
  assert.deepEqual(errors,[]);
  const report=createCoverageMap({});report.addFileCoverage(zero);report.merge(await page.evaluate(()=>globalThis.__coverage__));
  await page.close();
  const noAudio=await browser.newPage({viewport:{width:700,height:650}});
  noAudio.on('pageerror',e=>errors.push(e.message));
  await noAudio.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.fulfill({status:204}));
  await noAudio.addInitScript(()=>{
    Object.defineProperty(window,'AudioContext',{value:undefined});
    Object.defineProperty(window,'webkitAudioContext',{value:undefined});
    Object.defineProperty(window,'devicePixelRatio',{value:undefined});
    const getContext=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){
      return this.id==='minimap'&&type==='2d'?null:getContext.call(this,type,...args);
    };
  });
  await noAudio.goto(url);
  await noAudio.waitForFunction(()=>wildsFixture.hasRendered());
  await noAudio.evaluate(()=>wildsFixture.limitRendering());
  assert.equal(await noAudio.locator('#map-card').isHidden(),true);
  await noAudio.locator('#start-button').click();
  await noAudio.locator('#hud').waitFor({state:'visible'});
  await noAudio.keyboard.press('Escape');
  await noAudio.locator('#pause-overlay').waitFor({state:'visible'});
  await noAudio.locator('#resume-button').click();
  await noAudio.keyboard.press('Space');
  await noAudio.waitForFunction(()=>wildsFixture.state().strikeCooldown>0);
  assert.equal(await noAudio.evaluate(()=>wildsFixture.audioState()),null);
  await noAudio.setViewportSize({width:690,height:630});
  await noAudio.waitForFunction(()=>document.querySelector('#world').width===690);
  assert.deepEqual(errors,[]);
  report.merge(await noAudio.evaluate(()=>globalThis.__coverage__));
  await noAudio.close();
  const noGl=await browser.newPage();
  noGl.on('pageerror',e=>errors.push(e.message));
  await noGl.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.fulfill({status:204}));
  await noGl.addInitScript(()=>{
    const getContext=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args){
      return /webgl/i.test(type)?null:getContext.call(this,type,...args);
    };
  });
  await noGl.goto(url);
  await noGl.waitForFunction(()=>document.querySelector('#start-button').disabled);
  assert.match(await noGl.locator('.intro-copy').innerText(),/needs a browser with WebGL enabled/);
  assert.deepEqual(errors,[]);
  report.merge(await noGl.evaluate(()=>globalThis.__coverage__));
  assert.deepEqual(report.files(),['game.ts']);
  if(process.env.COVERAGE_OUTPUT) fs.writeFileSync(process.env.COVERAGE_OUTPUT, JSON.stringify(report.toJSON(),null,2)+'\n');
  console.log(JSON.stringify(report.getCoverageSummary().data));
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
