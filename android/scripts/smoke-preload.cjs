const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('Android',{
  log:(event,details)=>ipcRenderer.send('mobile-log',{event,details:JSON.parse(details)}),
  logs:()=>JSON.stringify({appVersion:'android-0.3.6',device:{sdk:35,manufacturer:'test',model:'phone',webview:'130'},events:[{time:Date.now(),event:'app_start',details:{}}]}),
  info:()=>'{"version":"0.3.6","platform":"android"}',
  accessibility:()=>true,
  observation:()=>JSON.stringify({app:'org.example.reader',title:'测试资料',fullscreen:false,idleSeconds:0,at:ipcRenderer.sendSync('mobile-clock')}),
  request:(id,route,body)=>ipcRenderer.send('mobile-request',{id,route,body:body?JSON.parse(body):undefined}),
  cancel:id=>ipcRenderer.send('mobile-cancel',id),
  command:(name,data)=>ipcRenderer.send('mobile-command',{name,data:JSON.parse(data)})
});
