import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const android=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),root=path.dirname(android);
await import('./prepare.mjs');
const sdk=process.env.ANDROID_HOME||path.join(root,'local-data/android-toolchain/sdk'),tools=path.join(sdk,'build-tools/35.0.0'),jar=path.join(sdk,'platforms/android-35/android.jar');
if(!fs.existsSync(jar)||!fs.existsSync(path.join(tools,'aapt.exe')))throw Error('Missing Android SDK platform 35/build-tools 35.0.0. Set ANDROID_HOME to an installed SDK.');
const work=path.join(android,'app/build/manual'),release=path.join(android,'release');fs.mkdirSync(work,{recursive:true});fs.mkdirSync(release,{recursive:true});
const run=(name,args,cwd=work)=>execFileSync(name,args,{cwd,stdio:'inherit',windowsHide:true});
const generated=path.join(work,'generated'),classes=path.join(work,'classes'),dex=path.join(work,'dex');for(const dir of [generated,classes,dex])fs.mkdirSync(dir,{recursive:true});
const unsigned=path.join(work,'unsigned.apk');
const manifest=path.join(work,'AndroidManifest.xml');fs.writeFileSync(manifest,fs.readFileSync(path.join(android,'app/src/main/AndroidManifest.xml'),'utf8').replace('<manifest ', '<manifest package="cc.plana.alive" '));
run(path.join(tools,'aapt.exe'),['package','-f','-M',manifest,'-S',path.join(android,'app/src/main/res'),'-A',path.join(android,'app/src/main/assets'),'-I',jar,'-F',unsigned,'-J',generated,'--min-sdk-version','26','--target-sdk-version','35','--version-code','21','--version-name','0.4.6','--custom-package','cc.plana.alive']);
const files=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):e.name.endsWith('.java')?[path.join(dir,e.name)]:[]);
// Vosk on-device speech recognition plus the JNA runtime it binds through.
const libs=path.join(android,'libs'),libJars=['vosk-classes.jar','jna-classes.jar'].map(name=>path.join(libs,name)).filter(name=>fs.existsSync(name));
run('javac',['-encoding','UTF-8','--release','8','-classpath',[jar,...libJars].join(';'),'-d',classes,...files(path.join(android,'app/src/main/java')),...files(generated)]);
run('jar',['--create','--file',path.join(work,'classes.jar'),'-C',classes,'.']);
run('java',['-cp',path.join(tools,'lib/d8.jar'),'com.android.tools.r8.D8','--lib',jar,...libJars.flatMap(name=>['--lib',name]),'--min-api','26','--output',dex,path.join(work,'classes.jar'),...libJars]);
run(path.join(tools,'aapt.exe'),['add',unsigned,'classes.dex'],dex);
// Native speech engine (Rust/ONNX Runtime), Vosk recognition and the shared C++ runtime they link to.
const nativeDir=process.env.PLANA_NATIVE_DIR||path.join(android,'native/arm64-v8a'),nativeLibs=['libc++_shared.so','libonnxruntime.so','libplana_speech_jni.so','libvosk.so','libjnidispatch.so'];
if(nativeLibs.every(name=>fs.existsSync(path.join(nativeDir,name)))){
    const abi=path.join(work,'lib/arm64-v8a');fs.mkdirSync(abi,{recursive:true});
    for(const name of nativeLibs)fs.copyFileSync(path.join(nativeDir,name),path.join(abi,name));
    run(path.join(tools,'aapt.exe'),['add',unsigned,...nativeLibs.map(name=>'lib/arm64-v8a/'+name)],work);
    console.log('Native speech libraries added from '+nativeDir);
}else console.warn('Native speech libraries skipped: '+nativeDir+' is incomplete.');
const aligned=path.join(work,'aligned.apk');run(path.join(tools,'zipalign.exe'),['-f','-p','4',unsigned,aligned]);
const privateDir=path.join(root,'deploy/private'),keyfile=path.join(privateDir,'android-signing.p12'),passwordFile=path.join(privateDir,'android-signing.password');fs.mkdirSync(privateDir,{recursive:true});
if(!fs.existsSync(keyfile)){
    if(!fs.existsSync(passwordFile))fs.writeFileSync(passwordFile,crypto.randomBytes(24).toString('base64'),{mode:0o600});
    run('keytool',['-genkeypair','-keystore',keyfile,'-storepass:file',passwordFile,'-keypass:file',passwordFile,'-storetype','PKCS12','-alias','plana','-keyalg','RSA','-keysize','3072','-validity','10000','-dname','CN=PLANA ALIVE Android']);
}
const output=path.join(release,'PlanaAlive-Android-0.4.6.apk');
run('java',['-jar',path.join(tools,'lib/apksigner.jar'),'sign','--ks',keyfile,'--ks-pass','file:'+passwordFile,'--out',output,aligned]);
run('java',['-jar',path.join(tools,'lib/apksigner.jar'),'verify','--verbose',output]);
console.log(output);console.log('SHA256 '+crypto.createHash('sha256').update(fs.readFileSync(output)).digest('hex'));
