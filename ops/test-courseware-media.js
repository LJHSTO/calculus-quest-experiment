'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {withStudyServer} = require('./r47-browser-fixture.cjs');
const {catalog} = require('../lib/courseware/classroom-audio');
const {lecturePage} = require('../lib/courseware/lecture-support');
const route = require('../data/multi-scene-learning-route.json');
const root = path.resolve(__dirname, '..');
const {tracks, files} = catalog(root, route);

async function checkAudio(page) {
  const manifest = new Set(require('../lib/protocol-dependencies').collectThreeArmManifestFiles(root));
  assert.equal(new Set(tracks.map(t=>t.point+':'+t.scene)).size, 36);
  for (const file of files) assert(manifest.has(file), file);
  assert(![...manifest].some(file=>file.includes('classroom-r63/')));
  for (const track of tracks) {
    assert(track.speech.length, track.point+' '+track.scene);
    if (track.scene==='slide' || track.scene==='supplement') {
      const lecture=lecturePage(track.point, track.scene==='slide'?1:2);
      assert.deepEqual(lecture.narration,track.speech.map(action=>action.text));
    }
    for (const action of track.speech) {
      assert(action.text.trim());
      assert.match(action.audioRef,track.scene==='supplement'?/^audio\/audio-\d+\.mp3$/:/^audio\/原音色讲解-[a-f0-9]+\.mp3$/);
      assert.doesNotMatch(action.text,/通过前三关|观察输出是否趋向四|任务四会换成/);
    }
  }
  const results = await page.evaluate(async tracks => {
    const decoder = new AudioContext();
    const rows = [];
    try {
      for (const {point,scene,audioRoot,speech} of tracks) {
        for (const {id,audioRef,text} of speech) {
          const file = `resources/${audioRoot}/${audioRef}`;
          const response = await fetch(file);
          if (!response.ok) throw Error(`${file} HTTP ${response.status}`);
          const data = await response.arrayBuffer();
          const hash = await crypto.subtle.digest('SHA-256',data);
          const sha256 = Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('');
          const buffer = await decoder.decodeAudioData(data);
          let peak=0, sum=0, active=0, count=0;
          for(let c=0;c<buffer.numberOfChannels;c++) {
            for(const sample of buffer.getChannelData(c)) {
              peak=Math.max(peak,Math.abs(sample));
              sum+=sample*sample;
              if(Math.abs(sample)>.005) active++;
              count++;
            }
          }
          rows.push({point,scene,id,file,text,sha256,duration:buffer.duration,peak,rms:Math.sqrt(sum/count),activeRatio:active/count});
        }
      }
      return rows;
    } finally { await decoder.close(); }
  },tracks);
  for (const item of results) {
    assert(item.duration>1 && item.peak>.02 && item.rms>.001 && item.activeRatio>.015,item.file);
    const bytes=fs.readFileSync(path.join(root,item.file));
    assert.equal(item.sha256,require('node:crypto').createHash('sha256').update(bytes).digest('hex'),item.file);
  }
  assert.equal(results.length,123);
  const sample=results[0], bytes=fs.readFileSync(path.join(root,sample.file));
  const url=new URL(sample.file,page.url()).href;
  for(const [range,begin,end] of [['0-7',0,8],['-6',bytes.length-6,bytes.length],[`${bytes.length-9}-`,bytes.length-9,bytes.length]]){
    const partial=await page.request.get(url,{headers:{Range:'bytes='+range}});
    assert.equal(partial.status(),206);
    assert.equal(partial.headers()['content-range'],`bytes ${begin}-${end-1}/${bytes.length}`);
    assert.deepEqual(await partial.body(),bytes.subarray(begin,end));
  }
  const invalid=await page.request.get(url,{headers:{Range:`bytes=${bytes.length}-`}});
  assert.equal(invalid.status(),416);
  assert.equal(invalid.headers()['content-range'],`bytes */${bytes.length}`);
  if (process.env.NARRATION_MEDIA_REPORT) fs.writeFileSync(process.env.NARRATION_MEDIA_REPORT,JSON.stringify(results,null,2));
  console.log(`PASS ${tracks.length} scenes, ${results.length} original MP3s fetched, decoded, non-silent and matched to source files`);
}

if (require.main===module) {
  withStudyServer('jump',async ({base})=>{
    const browser=await chromium.launch({channel:'chrome'});
    try {
      const page=await browser.newPage();
      await page.goto(base+'/');
      await checkAudio(page);
    } finally { await browser.close(); }
  }).catch(error=>{console.error(error);process.exitCode=1;});
}
module.exports={checkAudio,tracks};
