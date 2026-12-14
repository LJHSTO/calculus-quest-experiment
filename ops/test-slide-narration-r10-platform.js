'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {withStudyServer,openRehearsal,button}=require('./r47-browser-fixture.cjs');
const {tracks}=require('./test-courseware-media');
const {originalScenes}=require('../app/shared/core-learning-task');

async function playback(page,point,scene){
  const play=page.locator('[data-classroom-action="play"]');
  const replay=page.locator('[data-classroom-action="replay"]');
  const track=tracks.find(item=>item.point===point&&item.scene===scene);
  const playing=async action=>{
    const file=`/resources/${track.audioRoot}/${action.audioRef}`;
    await page.waitForFunction(file=>window.observedAudio.some(audio=>
      decodeURI(audio.currentSrc).endsWith(file)&&!audio.paused&&audio.currentTime>0),file);
    assert.equal(await page.locator('#classroom-lecture-text').textContent(),action.text);
    assert.equal(await page.evaluate(()=>observedAudio.filter(a=>!a.paused).length),1);
  };
  await play.click();
  await playing(track.speech[0]);
  assert.equal(await page.locator('.classroom-lecture-label').innerText(),'课件语音');
  assert.equal(await play.getAttribute('aria-label'),'暂停讲解');
  await play.click();
  await page.waitForFunction(()=>window.observedAudio.every(audio=>audio.paused));
  assert.equal(await play.getAttribute('aria-label'),'播放讲解');
  await replay.click();
  await playing(track.speech[0]);
  for(const action of track.speech.slice(1)){
    await page.evaluate(()=>{
      const media=observedAudio.find(a=>!a.paused);
      media.currentTime=media.duration-.08;
    });
    await playing(action);
  }
}
withStudyServer('jump',async ({base})=>{
  const browser=await chromium.launch({channel:'chrome'});
  try{
    for(const [point,scene] of Object.entries(originalScenes)){
      const page=await browser.newPage({viewport:{width:1470,height:835}});
      page.setDefaultTimeout(12000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',request=>{if(/classroom-r63|\.m4a(?:\?|$)/.test(request.url()))errors.push(request.url());});
      await page.addInitScript(()=>{
        const NativeAudio=window.Audio;
        window.observedAudio=[];
        window.Audio=function(...args){const audio=new NativeAudio(...args);observedAudio.push(audio);return audio;};
        window.Audio.prototype=NativeAudio.prototype;
      });
      await openRehearsal(page,base);
      await page.getByLabel('体验环节').selectOption(point);
      await button(page,'进入环节').click();
      await page.waitForFunction(id=>getUnit()?.id===id&&document.querySelector('[data-openmaic-page="1"]'),point);
      await playback(page,point,'slide');
      await page.locator('#learning-action-dock [data-learning-primary-action]:visible').last().click();
      await page.waitForFunction(()=>observedAudio.every(audio=>audio.paused)&&document.querySelector('[data-openmaic-page="2"]'));
      await playback(page,point,'supplement');
      await page.locator('[data-workspace-canvas="interactive"]:visible').click();
      await page.locator('[data-original-core-task] iframe:visible').waitFor();
      await page.waitForFunction(()=>observedAudio.every(audio=>audio.paused));
      await playback(page,point,scene.sceneType);
      for(const type of ['simulation','game','mindMap','visualization3d']){
        if(type===scene.sceneType)continue;
        await page.getByLabel('教师体验其他课件').selectOption(type);
        await page.locator(`iframe[data-context-scene-type="${type}"]:visible`).waitFor();
        await page.waitForFunction(()=>observedAudio.every(audio=>audio.paused));
        await playback(page,point,type);
      }
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('PASS',point,'讲解、补页、四类互动逐段字幕与原语音一致，暂停、重播、切页互斥');
    }
  }finally{await browser.close();}
}).catch(error=>{console.error(error);process.exitCode=1;});
