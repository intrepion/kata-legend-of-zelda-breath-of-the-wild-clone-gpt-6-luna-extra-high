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
    armRecover() { health=1; playerInvulnerable=0; enemies[0].attackTimer=0; }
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
  browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1000,height:700}});
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>route.request().url().startsWith(url+'/')?route.continue():route.fulfill({status:204}));
  await page.goto(url);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pause-overlay').isVisible(),false);
  await page.locator('#start-button').click();
  await page.locator('#hud').waitFor({state:'visible'});
  assert.match(await page.locator('#relic-count').innerText(),/0 \/ 3/);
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
  await page.keyboard.press('Space'); await page.keyboard.press('e');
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
  assert.deepEqual(errors,[]);
  const report=createCoverageMap({});report.addFileCoverage(zero);report.merge(await page.evaluate(()=>globalThis.__coverage__));
  assert.deepEqual(report.files(),['game.ts']);
  if(process.env.COVERAGE_OUTPUT) fs.writeFileSync(process.env.COVERAGE_OUTPUT, JSON.stringify(report.toJSON(),null,2)+'\n');
  console.log(JSON.stringify(report.getCoverageSummary().data));
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
