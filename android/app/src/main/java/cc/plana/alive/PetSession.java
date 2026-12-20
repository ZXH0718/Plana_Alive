package cc.plana.alive;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.util.*;
import java.util.concurrent.*;

final class PetSession {
    static final String HOME="https://appassets.androidplatform.net/index.html",CLOUD="http://8.156.38.132",VERSION="0.4.6";
    private static PetSession instance;
    final Context context;final WebView web;final SharedPreferences prefs;
    final ClientLog log;
    final CustomApi customApi;
    final VisionApi visionApi;
    final SpeechApi speechApi;
    final UpdateManager updateManager;
    final Asr asr;
    final ConcurrentHashMap<String,android.app.AlertDialog> toolDialogs=new ConcurrentHashMap<>();
    final ConcurrentHashMap<String,String> errorCodes=new ConcurrentHashMap<>();
    final ConcurrentHashMap<String,Socket> webSockets=new ConcurrentHashMap<>();
    final Handler main=new Handler(Looper.getMainLooper());
    final ExecutorService network=new ThreadPoolExecutor(3,3,0,TimeUnit.SECONDS,new ArrayBlockingQueue<>(6));
    final ConcurrentHashMap<String,HttpURLConnection> connections=new ConcurrentHashMap<>();
    final Set<String> waiting=ConcurrentHashMap.newKeySet(),cancelled=ConcurrentHashMap.newKeySet();
    final Map<String,String> cookies=new HashMap<>();
    final Object identityGate=new Object();
    private final AudioManager audioManager;private final AudioFocusRequest audioFocus;
    boolean loaded=false,overlay=false,pauseRequested=false;
    volatile long mainTickAt=android.os.SystemClock.elapsedRealtime();
    volatile String lastRoute="";
    volatile int results=0;
    long keepTaskUntil=0;
    String pendingShortcut;
    static PetSession get(Context c){if(instance==null)instance=new PetSession(c.getApplicationContext());return instance;}
    static boolean observing(){return instance!=null&&!instance.pauseRequested&&(instance.overlay||MainActivity.current!=null);}
    @SuppressWarnings("SetJavaScriptEnabled") private PetSession(Context c){
        context=c;log=new ClientLog(c);prefs=c.getSharedPreferences("plana",Context.MODE_PRIVATE);customApi=new CustomApi(c);visionApi=new VisionApi(c);speechApi=new SpeechApi(c);updateManager=new UpdateManager(c);asr=new Asr(c);
        try{JSONObject saved=new JSONObject(prefs.getString("cookies","{}"));Iterator<String> keys=saved.keys();while(keys.hasNext()){String key=keys.next();cookies.put(key,saved.getString(key));}}catch(Exception ignored){}
        audioManager=(AudioManager)c.getSystemService(Context.AUDIO_SERVICE);
        audioFocus=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setOnAudioFocusChangeListener(change->main.post(()->evaluate("window.mobileAudioFocus&&mobileAudioFocus("+change+")")),main).build();
        web=new WebView(c);web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings=web.getSettings();settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(false);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(false);settings.setSupportZoom(false);
        web.setImportantForAutofill(android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        web.addJavascriptInterface(new Bridge(),"Android");
        web.setWebChromeClient(new android.webkit.WebChromeClient(){
            @Override public boolean onJsConfirm(WebView view,String url,String message,android.webkit.JsResult result){
                if(!HOME.equals(url)){result.cancel();return true;}
                Context dialogContext=MainActivity.current!=null?MainActivity.current:context;
                if(dialogContext==context&&!android.provider.Settings.canDrawOverlays(context)){result.cancel();return true;}
                android.app.AlertDialog dialog=new android.app.AlertDialog.Builder(dialogContext).setTitle("普拉娜").setMessage(message).setNegativeButton("取消",(d,w)->result.cancel()).setPositiveButton("确认",(d,w)->result.confirm()).setOnCancelListener(d->result.cancel()).create();
                if(dialogContext==context)dialog.getWindow().setType(android.view.WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY);dialog.show();return true;
            }
            @Override public boolean onConsoleMessage(android.webkit.ConsoleMessage message){if(message.messageLevel()==android.webkit.ConsoleMessage.MessageLevel.ERROR){try{log.add("web_console_error",new JSONObject().put("line",Math.max(0,message.lineNumber())).put("source","webview"));}catch(Exception ignored){}}return true;}
        });
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !HOME.equals(r.getUrl().toString());}
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                try{
                    UriCheck check=new UriCheck(r.getUrl());
                    if(!check.allowed)return denied();
                    String file=check.path,extension=file.substring(file.lastIndexOf('.')+1);
                    String mime=extension.equals("js")?"text/javascript":extension.equals("css")?"text/css":extension.equals("html")?"text/html":extension.equals("json")?"application/json":extension.equals("png")?"image/png":extension.equals("ogg")?"audio/ogg":"application/octet-stream";
                    Map<String,String> headers=new HashMap<>();headers.put("X-Content-Type-Options","nosniff");
                    headers.put("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
                    return new WebResourceResponse(mime,"UTF-8",200,"OK",headers,context.getAssets().open("web"+file));
                }catch(Exception e){return denied();}
            }
            @Override public void onPageFinished(WebView v,String url){if(HOME.equals(url))pageLoaded();}
            @Override public void onReceivedError(WebView v,WebResourceRequest r,android.webkit.WebResourceError e){try{log.add("web_resource_error",new JSONObject().put("source","webview").put("errorType","LoadError"));}catch(Exception ignored){}}
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest r,WebResourceResponse response){try{log.add("web_resource_http",new JSONObject().put("status",response.getStatusCode()));}catch(Exception ignored){}}
            @Override public boolean onRenderProcessGone(WebView v,android.webkit.RenderProcessGoneDetail d){log.add("web_renderer_gone");message("角色画面已停止，请关闭后重新打开应用。");return true;}
        });
        web.loadUrl(HOME);
        main.post(new Runnable(){@Override public void run(){mainTickAt=android.os.SystemClock.elapsedRealtime();main.postDelayed(this,500);}});
    }
    static final class UriCheck{
        final boolean allowed;final String path;
        UriCheck(android.net.Uri u){path=u.getPath()==null?"/":u.getPath();allowed="https".equals(u.getScheme())&&"appassets.androidplatform.net".equals(u.getHost())&&u.getPort()==-1&&!path.contains("..")&&!path.contains("\\")&&!path.contains("\0");}
    }
    static WebResourceResponse denied(){return new WebResourceResponse("text/plain","UTF-8",403,"Blocked",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    void attach(ViewGroup parent,boolean isOverlay){
        if(web.getParent() instanceof ViewGroup)((ViewGroup)web.getParent()).removeView(web);
        parent.addView(web,new ViewGroup.LayoutParams(-1,-1));overlay=isOverlay;mode();
    }
    void mode(){evaluate("window.mobileMode&&mobileMode("+overlay+")");}
    void resume(){pauseRequested=false;keepTaskUntil=0;web.onResume();evaluate("window.mobileResume&&mobileResume()");}
    void pause(){pauseRequested=true;keepTaskUntil=0;evaluate("window.mobilePause&&mobilePause()");web.onPause();if(AwarenessService.instance!=null)AwarenessService.instance.clear();audioManager.abandonAudioFocusRequest(audioFocus);for(String id:waiting)cancelled.add(id);for(HttpURLConnection connection:connections.values())connection.disconnect();for(Socket socket:webSockets.values())try{socket.close();}catch(Exception ignored){}webSockets.clear();for(Map.Entry<String,android.app.AlertDialog> entry:toolDialogs.entrySet()){entry.getValue().dismiss();finishLocal(entry.getKey(),null,"已停止");}}
    void background(){if(System.currentTimeMillis()<keepTaskUntil){evaluate("window.mobileBackground&&mobileBackground()");web.onPause();main.postDelayed(()->{if(MainActivity.current==null&&!PetService.active&&System.currentTimeMillis()>=keepTaskUntil)pause();},120000);}else pause();}
    void back(){evaluate("window.mobileBack&&mobileBack()");}
    void shortcut(String name){if(name==null||!name.matches("[a-z]{1,20}"))return;if(loaded)evaluate("window.mobileShortcut&&mobileShortcut("+JSONObject.quote(name)+")");else pendingShortcut=name;}
    void message(String text){Toast.makeText(context,text,Toast.LENGTH_LONG).show();}
    private void pageLoaded(){
        loaded=true;
        List<String> queued;synchronized(pendingScripts){queued=new ArrayList<>(pendingScripts);pendingScripts.clear();}
        for(String script:queued)web.evaluateJavascript(script,null);
        mode();if(pauseRequested)pause();
        if(pendingShortcut!=null){String name=pendingShortcut;pendingShortcut=null;evaluate("window.mobileShortcut&&mobileShortcut("+JSONObject.quote(name)+")");}
    }
    final List<String> pendingScripts=Collections.synchronizedList(new ArrayList<>());
    void evaluate(String script){if(loaded)web.evaluateJavascript(script,null);else pendingScripts.add(script);}
    synchronized String cookieHeader(){StringBuilder out=new StringBuilder();for(Map.Entry<String,String> entry:cookies.entrySet())out.append(entry.getKey()).append('=').append(entry.getValue()).append("; ");return out.toString();}
    synchronized boolean hasDevice(){return cookies.containsKey("plana_device");}
    int sendHeaders(HttpURLConnection c,boolean get,String body,String id)throws IOException{
        if(!hasDevice()){synchronized(identityGate){return sendIdentifiedHeaders(c,get,body,id);}}
        return sendIdentifiedHeaders(c,get,body,id);
    }
    private int sendIdentifiedHeaders(HttpURLConnection c,boolean get,String body,String id)throws IOException{
        if(cancelled.contains(id))throw new IOException("已停止");
        c.setRequestProperty("Cookie",cookieHeader());c.setRequestProperty("User-Agent","PlanaAlive-Android/"+VERSION);
        if(!get){c.setRequestMethod("POST");c.setDoOutput(true);c.setRequestProperty("Content-Type","application/json; charset=utf-8");byte[] bytes=body.getBytes("UTF-8");c.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=c.getOutputStream()){out.write(bytes);}}
        int status=c.getResponseCode();remember(c);return status;
    }
    synchronized void remember(HttpURLConnection connection){
        for(Map.Entry<String,List<String>> entry:connection.getHeaderFields().entrySet())if("Set-Cookie".equalsIgnoreCase(entry.getKey()))for(String value:entry.getValue()){
            String pair=value.split(";",2)[0];int equal=pair.indexOf('=');if(equal>0){String key=pair.substring(0,equal);if(key.equals("plana_device")||key.equals("plana_session"))cookies.put(key,pair.substring(equal+1));}
        }
        prefs.edit().putString("cookies",new JSONObject(cookies).toString()).apply();
    }
    void result(String id,JSONObject value,String error){
        results++;
        String code=errorCodes.remove(id);String encoded=error==null?"null":JSONObject.quote(error);
        if(error!=null&&code!=null)try{encoded=new JSONObject().put("message",error).put("code",code).toString();}catch(Exception ignored){}
        final String failure=encoded;main.post(()->evaluate("window.nativeResult&&nativeResult("+JSONObject.quote(id)+","+(value==null?"null":value.toString())+","+failure+")"));
    }
    void finishLocal(String id,JSONObject value,String error){toolDialogs.remove(id);result(id,value,error);waiting.remove(id);cancelled.remove(id);}
    void local(String id,String route,String body){
        try{network.execute(()->{
            HttpURLConnection connection=null;boolean deferred=false;
            try{
                if(cancelled.contains(id))throw new IOException("已停止");
                JSONObject value, input=body==null?new JSONObject():new JSONObject(body);
                if(route.equals("/local-api/settings"))value=body==null?customApi.visible():customApi.save(input);
                else if(route.equals("/local-api/vision"))value=body==null?visionApi.visible():visionApi.save(input);
                else if(route.equals("/local-api/speech"))value=body==null?speechApi.visible():speechApi.save(input);
                else if(route.equals("/local-api/models"))value=customApi.models(input);
                else if(route.equals("/local-api/vision/models"))value=visionApi.models(input);
                else if(route.equals("/local-api/speech/models"))value=speechApi.models(input);
                else if(route.equals("/local/device/state"))value=new JSONObject().put("autoStart",prefs.getBoolean("autoStart",false)).put("version",VERSION);
                else if(route.equals("/local/device/update/check"))value=updateManager.check();
                else if(route.equals("/local/device/speech"))value=speechApi.speak(input.getString("text"));
                else if(route.equals("/local/device/visual")){
                    if(!prefs.getBoolean("agentEnabled",false)||!prefs.getBoolean("awarenessEnabled",false)||!prefs.getBoolean("visionEnabled",false)||pauseRequested)throw new IOException("窗口画面感知已关闭");
                    if(!visionApi.ready())throw new IOException("独立视觉通道尚未配置，请填写支持图片的模型、API 地址和 Key");
                    final AwarenessService service=AwarenessService.instance;if(service==null)throw new IOException("辅助功能未开启");
                    deferred=true;
                    main.post(()->{
                        String scene;
                        try{JSONObject snapshot=service.snapshot(false);scene=snapshot.optString("app","")+"\n"+snapshot.optString("title","");}catch(Exception e){finishLocal(id,null,"暂时无法读取窗口线索");return;}
                        service.screenshot(new AwarenessService.ScreenshotCallback(){
                            public void ready(String dataUrl,String error){
                                if(error!=null){finishLocal(id,null,error);return;}
                                network.execute(()->{
                                    HttpURLConnection connection=null;
                                    try{
                                        connection=visionApi.connection();if(cancelled.contains(id))throw new IOException("已停止");
                                        JSONObject summary=visionApi.complete(connection,dataUrl,"请识别当前窗口。");
                                        finishLocal(id,new JSONObject().put("visual",new JSONObject().put("summary",summary).put("at",System.currentTimeMillis()).put("source","independent-vision-model").put("window",scene)),null);
                                    }catch(Exception e){finishLocal(id,null,e.getMessage()==null?"视觉识别失败":e.getMessage());}
                                    finally{if(connection!=null)connection.disconnect();}
                                });
                            }
                        });
                    });
                    return;
                }
                else if(route.equals("/local-api/chat")){
                    connection=customApi.connection();connections.put(id,connection);if(cancelled.contains(id))throw new IOException("已停止");
                    try{value=customApi.complete(connection,input);}catch(Exception error){String message=error.getMessage();if(error instanceof IOException&&message!=null&&(message.startsWith("自定义 API")||message.startsWith("API Key")))throw error;throw new IOException("自定义 API 请求失败："+(message==null||message.trim().isEmpty()?error.getClass().getSimpleName():message));}
                }else if(route.equals("/local/device/settings")){
                    SharedPreferences.Editor edit=prefs.edit();for(String key:new String[]{"agentEnabled","awarenessEnabled","windowTextEnabled","visionEnabled"})if(input.has(key))edit.putBoolean(key,input.getBoolean(key));
                    if(input.has("visionInterval"))edit.putInt("visionInterval",Math.max(15,Math.min(600,input.optInt("visionInterval",30))));
                    if(input.has("awarenessPausedUntil"))edit.putLong("awarenessPausedUntil",Math.max(0,input.getLong("awarenessPausedUntil")));
                    edit.commit();if(AwarenessService.instance!=null&&(!prefs.getBoolean("agentEnabled",false)||!prefs.getBoolean("awarenessEnabled",false)||System.currentTimeMillis()<prefs.getLong("awarenessPausedUntil",0)))AwarenessService.instance.clear();
                    value=new JSONObject().put("accessibility",AwarenessService.instance!=null);
                }else if(route.equals("/local/device/context")){
                    deferred=true;main.post(()->{try{if(cancelled.contains(id)||pauseRequested)throw new IOException("已停止");AwarenessService service=AwarenessService.instance;finishLocal(id,new JSONObject().put("observation",service==null?JSONObject.NULL:service.snapshot(input.optBoolean("text"))),null);}catch(Exception e){finishLocal(id,null,"暂时无法读取窗口线索");}});return;
                }else if(route.equals("/local/device/tool")){
                    if(!prefs.getBoolean("agentEnabled",false)||pauseRequested)throw new IOException("手机助手已关闭或暂停");
                    String tool=input.getString("name");JSONObject args=input.getJSONObject("args");
                    if(Arrays.asList("open_url","open_app").contains(tool)){PhoneTools.action(PetSession.this,id,input);deferred=true;return;}
                    if(tool.equals("read_web")&&args.length()==1)value=PublicWebReader.fetch(PetSession.this,id,args.getString("url"),false);
                    else if(tool.equals("search_web")&&args.length()==1){String query=args.getString("query");if(query.trim().isEmpty()||query.length()>200)throw new IOException("搜索关键词无效");value=PublicWebReader.fetch(PetSession.this,id,"https://www.bing.com/search?format=rss&q="+java.net.URLEncoder.encode(query,"UTF-8"),true);}
                    else value=PhoneTools.query(context,input);
                }else throw new IOException("不支持的本机请求");
                if(cancelled.contains(id))throw new IOException("已停止");result(id,value,null);
            }catch(Exception error){try{log.add("local_request_failed",new JSONObject().put("errorType",error.getClass().getSimpleName()));}catch(Exception ignored){}result(id,null,error.getMessage()==null?"本机处理失败，请重试":error.getMessage());}
            finally{if(connection!=null)connection.disconnect();connections.remove(id);if(!deferred){waiting.remove(id);cancelled.remove(id);}}
        });}catch(RejectedExecutionException error){finishLocal(id,null,"请求较多，请稍后重试");}
    }
    final class Bridge {
        @JavascriptInterface public void log(String event,String details){try{PetSession.this.log.add(event,new JSONObject(details));}catch(Exception ignored){}}
        @JavascriptInterface public String logs(){return PetSession.this.log.snapshot();}
        @JavascriptInterface public String info(){return "{\"version\":\""+VERSION+"\",\"platform\":\"android\"}";}
        @JavascriptInterface public String diag(){try{return new JSONObject().put("waiting",waiting.size()).put("lastRoute",lastRoute).put("results",results).put("mainAgeMs",android.os.SystemClock.elapsedRealtime()-mainTickAt).put("loaded",loaded).put("pause",pauseRequested).put("overlay",overlay).toString();}catch(Exception e){return "{}";}}
        @JavascriptInterface public String speechProgress(){return LocalSpeech.progress().toString();}
        @JavascriptInterface public void speechWarm(){LocalSpeech.warm();}
        @JavascriptInterface public String observation(){try{return AwarenessService.instance==null?"null":String.valueOf(AwarenessService.instance.snapshot(false));}catch(Exception e){return "null";}}
        @JavascriptInterface public boolean accessibility(){return AwarenessService.instance!=null;}
        @JavascriptInterface public void asrStart(){asr.start();}
        @JavascriptInterface public void asrStop(){asr.stop();}
        @JavascriptInterface public void asrCancel(){asr.cancel();}
        @JavascriptInterface public String asrPoll(){return asr.poll();}
        @JavascriptInterface public boolean asrPermission(){return asr.permitted();}
        @JavascriptInterface public void asrRequest(){main.post(()->{if(MainActivity.current!=null)MainActivity.current.requestMicrophone();else asr.start();});}
        @JavascriptInterface public void cancel(String id){if(waiting.contains(id))cancelled.add(id);HttpURLConnection c=connections.remove(id);if(c!=null)c.disconnect();Socket socket=webSockets.remove(id);if(socket!=null)try{socket.close();}catch(Exception ignored){}main.post(()->{android.app.AlertDialog dialog=toolDialogs.remove(id);if(dialog!=null){dialog.dismiss();finishLocal(id,null,"已停止");}});}
        @JavascriptInterface public void request(String id,String route,String body){
            lastRoute=route;
            if(id==null||!id.matches("[a-zA-Z0-9-]{1,80}"))return;
            boolean get=body==null||body.equals("null");
            boolean localRoute=(get?Arrays.asList("/local-api/settings","/local-api/vision","/local-api/speech","/local/device/state","/local/device/update/check"):Arrays.asList("/local-api/settings","/local-api/chat","/local-api/vision","/local-api/speech","/local-api/models","/local-api/vision/models","/local-api/speech/models","/local/device/settings","/local/device/context","/local/device/visual","/local/device/speech","/local/device/tool")).contains(route);
            if(localRoute){if(!get&&body.length()>160000){result(id,null,"请求过大");return;}if(waiting.size()>=6||!waiting.add(id)){result(id,null,"请求较多，请稍后重试");return;}local(id,route,get?null:body);return;}
            if(!(get?Arrays.asList("/api/inference/config","/api/releases/latest"):Arrays.asList("/api/chat","/api/tts","/api/feedback","/api/diagnostics/logs")).contains(route)||(!get&&body.length()>(route.equals("/api/chat")?100000:route.equals("/api/diagnostics/logs")?65536:20000))){result(id,null,"请求格式无效");return;}
            if(waiting.size()>=6||!waiting.add(id)){result(id,null,"请求较多，请稍后重试");return;}
            try{network.execute(()->{
                HttpURLConnection c=null;
                long began=android.os.SystemClock.elapsedRealtime();
                try{
                    log.add("request_start",new JSONObject().put("route",route));
                    if(cancelled.contains(id))throw new IOException("已停止");
                    c=(HttpURLConnection)new URL(CLOUD+route).openConnection();connections.put(id,c);
                    if(cancelled.contains(id))throw new IOException("已停止");
                    c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(route.equals("/api/tts")?90000:60000);
                    int status=sendHeaders(c,get,body,id);String upstreamCode=c.getHeaderField("X-Plana-Error-Code");if(upstreamCode!=null&&upstreamCode.matches("[a-z0-9_]{1,64}"))errorCodes.put(id,upstreamCode);
                    log.add("request_response",new JSONObject().put("route",route).put("status",status).put("elapsedMs",android.os.SystemClock.elapsedRealtime()-began));
                    InputStream input=status>=400?c.getErrorStream():c.getInputStream();if(input==null)throw new IOException("云端请求失败（"+status+"）");
                    ByteArrayOutputStream output=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
                    try(InputStream stream=input){while((n=stream.read(buffer))!=-1){if(output.size()+n>25000000)throw new IOException("服务返回内容过大");output.write(buffer,0,n);}}
                    byte[] bytes=output.toByteArray();
                    if(status!=200&&status!=202){String message="云端请求失败（"+status+"）";try{JSONObject failure=new JSONObject(new String(bytes,"UTF-8"));message=failure.optString("error",message);String code=failure.optString("code","");if(!code.isEmpty())errorCodes.put(id,code);}catch(Exception ignored){}throw new IOException(message);}
                    JSONObject value=route.equals("/api/tts")?new JSONObject().put("audio",android.util.Base64.encodeToString(bytes,android.util.Base64.NO_WRAP)):new JSONObject(new String(bytes,"UTF-8"));result(id,value,null);
                }catch(Exception e){try{log.add("request_failed",new JSONObject().put("route",route).put("errorType",e.getClass().getSimpleName()).put("elapsedMs",android.os.SystemClock.elapsedRealtime()-began));}catch(Exception ignored){}result(id,null,e instanceof SocketTimeoutException?"云端响应超时，请重试":e.getMessage()==null?"连接失败，请检查网络":e.getMessage());}
                finally{connections.remove(id);waiting.remove(id);cancelled.remove(id);if(c!=null)c.disconnect();}
            });}catch(RejectedExecutionException e){waiting.remove(id);cancelled.remove(id);result(id,null,"请求较多，请稍后重试");}
        }
        @JavascriptInterface public void command(String name,String data){main.post(()->{
            try{
                JSONObject value=data==null?new JSONObject():new JSONObject(data);
                if(Arrays.asList("overlay","open","close","resize","lock","pass").contains(name))log.add("control_"+name);
                if(name.equals("overlay")&&MainActivity.current!=null)MainActivity.current.enableOverlay();
                else if(name.equals("open")){Intent i=new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);context.startActivity(i);}
                else if(name.equals("close")){context.stopService(new Intent(context,PetService.class));}
                else if(name.equals("background")&&MainActivity.current!=null)MainActivity.current.moveTaskToBack(true);
                else if(name.equals("drag")&&PetService.instance!=null)PetService.instance.drag(value.optDouble("dx"),value.optDouble("dy"));
                else if(name.equals("focus")&&PetService.instance!=null)PetService.instance.focus(value.optBoolean("value"));
                else if(name.equals("resize")&&PetService.instance!=null){if(value.has("width"))PetService.instance.geometry(value);else PetService.instance.resize(value.optDouble("scale",1));}
                else if(name.equals("lock")&&PetService.instance!=null)PetService.instance.lock(value.optBoolean("value"));
                else if(name.equals("pass")&&PetService.instance!=null)PetService.instance.passthrough(value.optBoolean("value"));
                else if(name.equals("audio"))audioManager.requestAudioFocus(audioFocus);
                else if(name.equals("accessibility")){Intent i=new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);context.startActivity(i);}
                else if(name.equals("autostart")){prefs.edit().putBoolean("autoStart",value.optBoolean("value",false)).commit();}
                else if(name.equals("install-update"))updateManager.install(value.optString("url"),value.optString("version"));
                else if(name.equals("notify")){
                    android.app.NotificationManager notifications=(android.app.NotificationManager)context.getSystemService(Context.NOTIFICATION_SERVICE);
                    android.app.NotificationChannel channel=new android.app.NotificationChannel("reminder","提醒",android.app.NotificationManager.IMPORTANCE_DEFAULT);
                    notifications.createNotificationChannel(channel);
                    Intent open=new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
                    int flags=android.app.PendingIntent.FLAG_UPDATE_CURRENT|android.app.PendingIntent.FLAG_IMMUTABLE;
                    android.app.Notification notification=new android.app.Notification.Builder(context,"reminder")
                        .setSmallIcon(cc.plana.alive.R.drawable.ic_plana).setContentTitle(value.optString("title","普拉娜")).setContentText(value.optString("text",""))
                        .setAutoCancel(true).setContentIntent(android.app.PendingIntent.getActivity(context,0,open,flags)).build();
                    notifications.notify((int)(System.currentTimeMillis()%100000),notification);
                }
                else if(name.equals("export-logs")||name.equals("share-logs")){
                    Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT,"普拉娜诊断日志").putExtra(Intent.EXTRA_TEXT,log.snapshot());
                    context.startActivity(Intent.createChooser(share,"分享诊断日志").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                }
            }catch(Exception e){try{log.add("control_failed",new JSONObject().put("errorType",e.getClass().getSimpleName()));}catch(Exception ignored){}message("操作未完成，请重新打开应用。");}
        });}
    }
}
