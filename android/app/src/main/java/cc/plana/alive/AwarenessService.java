package cc.plana.alive;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.os.Build;
import android.os.SystemClock;
import android.util.Base64;
import android.view.Display;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.util.*;

/** Opt-in, read-only accessibility evidence. Screenshots are only captured for an explicitly configured vision channel. */
public final class AwarenessService extends AccessibilityService {
    static volatile AwarenessService instance;
    private String app="",title="";private int windowId=-1;
    private long lastEvent=0;
    @Override protected void onServiceConnected(){instance=this;}
    private SharedPreferences settings(){return getSharedPreferences("plana",MODE_PRIVATE);}
    private boolean allowed(){SharedPreferences p=settings();return PetSession.observing()&&p.getBoolean("agentEnabled",false)&&p.getBoolean("awarenessEnabled",false)&&System.currentTimeMillis()>=p.getLong("awarenessPausedUntil",0);}
    static String mask(String text){return text.replaceAll("(?i)https?://\\S+","[网页地址]").replaceAll("(?i)[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}","[邮箱]").replaceAll("(?i)(?:sk-|token[=: ]+)[\\w-]+","[已隐藏]").replaceAll("[\\x00-\\x1f\\x7f]"," ");}
    private boolean sensitive(String value){return value.matches("(?is).*(password|credential|incognito|inprivate|private browsing|bitwarden|keepass|隐私|无痕|隐身|密码|验证码|支付|网银|银行|口令|登录|sign.?in|log.?in).*");}
    @Override public synchronized void onAccessibilityEvent(AccessibilityEvent event){
        if(!allowed()){clear();return;}
        String name=event.getPackageName()==null?"":event.getPackageName().toString();
        if(event.getEventType()!=AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED){if(name.equals(app))lastEvent=SystemClock.elapsedRealtime();return;}
        if(name.equals(getPackageName()))return; // Keep the external target while the composer is open.
        String heading=event.getText().isEmpty()?"":String.valueOf(event.getText().get(0));
        if(sensitive(name+" "+heading)){clear();return;}
        app=name;title=mask(heading);if(title.length()>240)title=title.substring(0,240);
        windowId=event.getWindowId();lastEvent=SystemClock.elapsedRealtime();
    }
    synchronized void clear(){app="";title="";windowId=-1;lastEvent=0;}
    synchronized JSONObject snapshot(boolean readText)throws Exception {
        if(!allowed()||app.isEmpty())return null;
        android.os.PowerManager power=(android.os.PowerManager)getSystemService(POWER_SERVICE);
        android.app.KeyguardManager keyguard=(android.app.KeyguardManager)getSystemService(KEYGUARD_SERVICE);
        if(!power.isInteractive()||keyguard.isKeyguardLocked()){clear();return null;}
        if(app.length()>80)return null;
        JSONObject value=new JSONObject().put("app",app).put("title",title).put("idleSeconds",Math.min(86400,(SystemClock.elapsedRealtime()-lastEvent)/1000)).put("fullscreen",false).put("at",System.currentTimeMillis());
        // We cannot infer user inactivity from window changes. The field only suppresses stale scenes.
        if(readText&&settings().getBoolean("windowTextEnabled",false)) {
            AccessibilityNodeInfo root=null;
            try {
                for(AccessibilityWindowInfo window:getWindows())if(window.getId()==windowId){root=window.getRoot();break;}
                if(root==null){AccessibilityNodeInfo current=getRootInActiveWindow();if(current!=null&&app.contentEquals(current.getPackageName()==null?"":current.getPackageName()))root=current;else if(current!=null)current.recycle();}
                StringBuilder text=new StringBuilder();boolean truncated=false;
                if(root!=null){
                    ArrayDeque<AccessibilityNodeInfo> queue=new ArrayDeque<>();queue.add(root);root=null;int visited=0;long deadline=SystemClock.elapsedRealtime()+500;
                    Set<String> seen=new HashSet<>();
                    try{while(!queue.isEmpty()){
                        if(visited++>=600||text.length()>=6000||SystemClock.elapsedRealtime()>deadline){truncated=true;break;}
                        AccessibilityNodeInfo node=queue.remove();
                        try{
                            if(!node.isVisibleToUser()||node.isPassword())continue;
                            Rect bounds=new Rect();node.getBoundsInScreen(bounds);if(bounds.isEmpty())continue;
                            CharSequence raw=node.getText();if(raw==null)raw=node.getContentDescription();
                            if(raw!=null){String line=mask(raw.toString()).trim();if(sensitive(line)){text.setLength(0);break;}if(!line.isEmpty()&&seen.add(line))text.append(line).append('\n');}
                            for(int i=0;i<node.getChildCount();i++){AccessibilityNodeInfo child=node.getChild(i);if(child!=null)queue.add(child);}
                        }finally{node.recycle();}
                    }}finally{for(AccessibilityNodeInfo node:queue)node.recycle();}
                }
                String excerpt=text.toString().trim();if(excerpt.length()>6000){excerpt=excerpt.substring(0,6000);truncated=true;}
                value.put("content",new JSONObject().put("status",excerpt.isEmpty()?"unavailable":"readable").put("text",excerpt).put("source","android-accessibility").put("at",System.currentTimeMillis()).put("truncated",truncated));
            }finally{if(root!=null)root.recycle();}
        }
        return value;
    }
    interface ScreenshotCallback { void ready(String dataUrl,String error); }
    /** Captures the current display for the independent vision channel; Android 11+. */
    void screenshot(ScreenshotCallback callback){
        if(!allowed()){callback.ready(null,"请先开启环境感知");return;}
        if(Build.VERSION.SDK_INT<30){callback.ready(null,"Android 11 及以上才支持画面识别");return;}
        takeScreenshot(Display.DEFAULT_DISPLAY,getMainExecutor(),new TakeScreenshotCallback(){
            @Override public void onSuccess(ScreenshotResult result){
                Bitmap bitmap=null;
                try{
                    bitmap=Bitmap.wrapHardwareBuffer(result.getHardwareBuffer(),result.getColorSpace());
                    if(bitmap==null){callback.ready(null,"截图失败");return;}
                    Bitmap soft=bitmap.copy(Bitmap.Config.ARGB_8888,false);
                    if(soft==null){callback.ready(null,"截图失败");return;}
                    ByteArrayOutputStream out=new ByteArrayOutputStream();
                    soft.compress(Bitmap.CompressFormat.JPEG,70,out);
                    soft.recycle();
                    callback.ready("data:image/jpeg;base64,"+Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP),null);
                }catch(Exception e){callback.ready(null,"截图失败");}
                finally{
                    if(bitmap!=null)bitmap.recycle();
                    try{result.getHardwareBuffer().close();}catch(Exception ignored){}
                }
            }
            @Override public void onFailure(int errorCode){callback.ready(null,"截图失败（"+errorCode+"）");}
        });
    }
    @Override public void onInterrupt(){clear();}
    @Override public void onDestroy(){instance=null;clear();super.onDestroy();}
}
