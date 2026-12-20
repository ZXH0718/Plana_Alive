package cc.plana.alive;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.widget.FrameLayout;

public final class MainActivity extends Activity {
    private FrameLayout root;
    static MainActivity current;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);current=this;root=new FrameLayout(this);setContentView(root);
        root.setOnApplyWindowInsetsListener((view,insets)->{if(Build.VERSION.SDK_INT>=30){android.graphics.Insets bars=insets.getInsets(android.view.WindowInsets.Type.systemBars());view.setPadding(bars.left,bars.top,bars.right,bars.bottom);}else view.setPadding(insets.getSystemWindowInsetLeft(),insets.getSystemWindowInsetTop(),insets.getSystemWindowInsetRight(),insets.getSystemWindowInsetBottom());return insets;});
        PetSession.get(this).shortcut(getIntent().getStringExtra("shortcut"));
    }
    @Override public void onNewIntent(Intent intent){super.onNewIntent(intent);setIntent(intent);PetSession.get(this).shortcut(intent.getStringExtra("shortcut"));}
    @Override public void onResume() {
        super.onResume();current=this;
        stopService(new Intent(this,PetService.class));
        PetSession.get(this).attach(root,false);
        PetSession.get(this).resume();
    }
    @Override public void onStop() {super.onStop();if(current==this)current=null;if(!PetService.active)PetSession.get(this).background();}
    @Override public void onDestroy(){if(current==this)current=null;super.onDestroy();}
    void enableOverlay() {
        if(!Settings.canDrawOverlays(this)) {
            startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,Uri.parse("package:"+getPackageName())));
            PetSession.get(this).message("请允许显示在其他应用上层，返回后再次点击开启悬浮角色。");return;
        }
        if(Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=android.content.pm.PackageManager.PERMISSION_GRANTED){requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},10);return;}
        startForegroundService(new Intent(this,PetService.class));moveTaskToBack(true);
    }
    void requestMicrophone() {
        if (Build.VERSION.SDK_INT >= 23 && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) { requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 11); return; }
        PetSession.get(this).evaluate("window.mobileMicrophone&&mobileMicrophone(true)");
    }
    @Override public void onRequestPermissionsResult(int request,String[] permissions,int[] results){super.onRequestPermissionsResult(request,permissions,results);if(request==10){if(results.length>0&&results[0]==0)enableOverlay();else PetSession.get(this).message("悬浮模式需要通知按钮来恢复触摸和关闭角色，请允许通知后再开启。");}else if(request==11){boolean granted=results.length>0&&results[0]==0;PetSession.get(this).evaluate("window.mobileMicrophone&&mobileMicrophone("+granted+")");}}
    @Override public void onBackPressed(){PetSession.get(this).back();}
}
