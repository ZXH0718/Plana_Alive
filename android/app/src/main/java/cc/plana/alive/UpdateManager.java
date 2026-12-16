package cc.plana.alive;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import org.json.JSONObject;
import java.io.*;
import java.net.*;

/** Checks the signed release envelope and downloads an Android APK update. */
final class UpdateManager {
    private final Context context;
    UpdateManager(Context context){this.context=context;}
    private static String read(InputStream input,int limit)throws IOException {
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
        try(InputStream in=input){while((n=in.read(buffer))!=-1){if(out.size()+n>limit)throw new IOException("回复过大");out.write(buffer,0,n);}}
        return new String(out.toByteArray(),"UTF-8");
    }
    static int parse(String value){try{return Integer.parseInt(value);}catch(Exception e){return -1;}}
    static int compare(String a,String b){
        String[] x=a.split("[.-]"),y=b.split("[.-]");int n=Math.max(x.length,y.length);
        for(int i=0;i<n;i++){
            String p=i<x.length?x[i]:"0",q=i<y.length?y[i]:"0";int pi=parse(p),qi=parse(q);
            if(pi>=0&&qi>=0){if(pi!=qi)return Integer.compare(pi,qi);}
            else if(pi<0&&qi>=0)return -1;
            else if(pi>=0&&qi<0)return 1;
            else {int c=p.compareTo(q);if(c!=0)return c;}
        }
        return 0;
    }
    JSONObject check()throws Exception {
        HttpURLConnection c=(HttpURLConnection)new URL(PetSession.CLOUD+"/api/releases/latest").openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(60000);
        int status=c.getResponseCode();if(status!=200)throw new IOException("检查更新失败（"+status+"）");
        JSONObject envelope=new JSONObject(read(c.getInputStream(),400000));
        byte[] payload=java.util.Base64.getDecoder().decode(envelope.getString("payload"));
        JSONObject data=new JSONObject(new String(payload,"UTF-8"));
        JSONObject android=data.optJSONObject("android");
        if(android==null)return new JSONObject().put("available",false).put("message","服务器尚未发布 Android 版本");
        String version=android.optString("version","");
        String current=context.getPackageManager().getPackageInfo(context.getPackageName(),0).versionName;
        boolean available=!version.isEmpty()&&compare(version,current)>0;
        String downloadPath=android.optString("downloadPath","");
        return new JSONObject().put("available",available).put("version",version).put("notes",android.optString("notes","")).put("apkUrl",downloadPath.isEmpty()?"":PetSession.CLOUD+downloadPath).put("sha256",android.optString("sha256","")).put("message",available?"":"已是最新版本");
    }
    void install(String url,String version)throws Exception {
        if(url==null||!url.startsWith("https://")&&!url.startsWith("http://"))throw new IOException("更新地址无效");
        if(Build.VERSION.SDK_INT>=26&&!context.getPackageManager().canRequestPackageInstalls()){
            Intent intent=new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+context.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            throw new IOException("请允许安装未知应用后重新点击更新");
        }
        DownloadManager manager=(DownloadManager)context.getSystemService(Context.DOWNLOAD_SERVICE);
        DownloadManager.Request request=new DownloadManager.Request(Uri.parse(url));
        request.setTitle("普拉娜更新 "+version);request.setDescription("正在下载安装包，完成后请在通知栏点击安装");
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setDestinationInExternalFilesDir(context,Environment.DIRECTORY_DOWNLOADS,"PlanaAlive-"+version+".apk");
        request.setMimeType("application/vnd.android.package-archive");
        manager.enqueue(request);
    }
}
