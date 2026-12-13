'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {withStudyServer,openRehearsal,button}=require('./r47-browser-fixture.cjs');
const tracks=require('../app/shared/classroom-narration');
const {originalScenes}=require('../app/shared/core-learning-task');

async function playback(page,point,scene){
  const play=page.locator('[data-classroom-action="play"]');
  const replay=page.locator('[data-classroom-action="replay"]');
  const target=tracks.actions(point,scene)[0];
  await play.click();
  await page.waitForFunction(file=>window.observedAudio.some(audio=>audio.currentSrc.endsWith(file)&&!audio.paused&&audio.currentTime>0),target.audioRef);
  assert.equal(await page.locator('#classroom-lecture-text').innerText(),target.text);
  assert.equal(await play.getAttribute('aria-label'),'暂停讲解');
  await play.click();
  await page.waitForFunction(()=>window.observedAudio.every(audio=>audio.paused));
  assert.equal(await play.getAttribute('aria-label'),'播放讲解');
  await replay.click();
  await page.waitForFunction(file=>window.observedAudio.some(audio=>audio.currentSrc.endsWith(file)&&!audio.paused),target.audioRef);
  assert.equal(await page.evaluate(()=>observedAudio.filter(a=>!a.paused).length),1);
}
withStudyServer('jump',async ({base})=>{
  const browser=await chromium.launch({channel:'chrome'});
  try{
    for(const [point,scene] of Object.entries(originalScenes)){
      const page=await browser.newPage({viewport:{width:1470,height:835}});
      page.setDefaultTimeout(12000);
      const errors=[];
      page.on('pageerror',error=>errors.push(error.message));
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
      assert.deepEqual(errors,[]);
      await page.close();
      console.log('PASS',point,'讲解、补页、核心互动的字幕和音源一致，暂停、重播、切页互斥');
    }
  }finally{await browser.close();}
}).catch(error=>{console.error(error);process.exitCode=1;});
