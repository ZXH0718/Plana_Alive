import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {catalogFor} from '../../model-data.mjs';
const android=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.dirname(android),out=path.join(android,'app/src/main/assets/web');
fs.mkdirSync(out,{recursive:true});
for(const name of fs.readdirSync(path.join(android,'web')))fs.copyFileSync(path.join(android,'web',name),path.join(out,name));
const shared=['renderer.js','render-quality.js','chat-request.js','live-identity.js','emotions.js','expressive-pose.js','speech-performance.js','desktop-interaction.js','audio.js','conversation.js','speech-segments.js','chat-protocol.js','desktop-agent.js','reply-lifetime.js','hit-region.js','visual-context.js','client-reply.js'];
fs.mkdirSync(path.join(out,'shared'),{recursive:true});
for(const name of shared)fs.copyFileSync(path.join(root,'public',name),path.join(out,'shared',name));
// Ship only the selected model and interaction lines; exclude server config and data.
for(const name of ['NP0035_spr.skel','NP0035_spr.atlas','NP0035_spr.png']){
    fs.mkdirSync(path.join(out,'assets'),{recursive:true});fs.copyFileSync(path.join(root,'public/assets',name),path.join(out,'assets',name));
}
fs.mkdirSync(path.join(out,'vendor'),{recursive:true});fs.copyFileSync(path.join(root,'public/vendor/spine-webgl.js'),path.join(out,'vendor/spine-webgl.js'));
fs.mkdirSync(path.join(out,'voices'),{recursive:true});
for(let i=1;i<=5;i++){const name=`np0035_work_talk_${i}.ogg`;fs.copyFileSync(path.join(root,'desktop/ui/voices',name),path.join(out,'voices',name));}
fs.writeFileSync(path.join(out,'catalog.json'),JSON.stringify({plana:catalogFor(path.join(root,'public')).plana}));
fs.copyFileSync(path.join(root,'desktop/update-public-key.json'),path.join(out,'update-public-key.json'));
fs.mkdirSync(path.join(out,'assets/standby'),{recursive:true});
for(const name of ['character.png','closed.png','eye-mask.png','halo.png'])fs.copyFileSync(path.join(root,'desktop-next/assets/standby',name),path.join(out,'assets/standby',name));
fs.copyFileSync(path.join(root,'desktop-next/src/assets/startup-plana-connecting-hd.png'),path.join(out,'assets/startup-connecting.png'));
fs.copyFileSync(path.join(root,'desktop-next/src/assets/startup-plana-complete-hd.png'),path.join(out,'assets/startup-complete.png'));
console.log('Android model, client modules and interaction voices prepared.');

fs.copyFileSync(path.join(root,'desktop/ui/proactive-controller.js'),path.join(out,'shared/proactive-controller.js'));
fs.writeFileSync(path.join(out,'shared/plana-prompt.json'),JSON.stringify({systemPrompt:fs.readFileSync(path.join(root,'prompts/plana.system.md'),'utf8').trim()}));
// On-device GPT-SoVITS speech bundle (~1.5GB): not in git; set PLANA_SPEECH_DIR or place it at android/speech.
const speechSource=process.env.PLANA_SPEECH_DIR||path.join(android,'speech'),speechOut=path.join(android,'app/src/main/assets/speech');
if(fs.existsSync(path.join(speechSource,'bundle.version'))){
    const copy=(from,to)=>{fs.mkdirSync(to,{recursive:true});for(const entry of fs.readdirSync(from,{withFileTypes:true}))entry.isDirectory()?copy(path.join(from,entry.name),path.join(to,entry.name)):fs.copyFileSync(path.join(from,entry.name),path.join(to,entry.name));};
    fs.rmSync(speechOut,{recursive:true,force:true});copy(speechSource,speechOut);
    console.log('On-device speech bundle prepared from '+speechSource);
}else console.warn('On-device speech bundle skipped: '+speechSource+'/bundle.version not found (set PLANA_SPEECH_DIR).');
