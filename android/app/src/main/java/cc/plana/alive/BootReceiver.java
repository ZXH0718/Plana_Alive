package cc.plana.alive;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Optional auto-start after device boot. */
public final class BootReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent intent){
        if(!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()))return;
        if(!context.getSharedPreferences("plana",Context.MODE_PRIVATE).getBoolean("autoStart",false))return;
        Intent launch=new Intent(context,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK|Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        context.startActivity(launch);
    }
}
