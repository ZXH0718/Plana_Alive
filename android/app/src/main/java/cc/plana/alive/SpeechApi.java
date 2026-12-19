package cc.plana.alive;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Independent speech provider (OpenAI Audio Speech / GPT-SoVITS / project TTS). Key stays on device. */
final class SpeechApi {
    private final SharedPreferences prefs;
    SpeechApi(Context context){prefs=context.getSharedPreferences("speech-api",Context.MODE_PRIVATE);LocalSpeech.attach(context);}
    private SecretKey key() throws Exception {
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
        if(store.containsAlias("plana-speech-api"))return (SecretKey)store.getKey("plana-speech-api",null);
        KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder("plana-speech-api",KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }
    private String encrypt(String text)throws Exception {
        if(text.isEmpty())return "";
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key());
        return Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(cipher.doFinal(text.getBytes("UTF-8")),Base64.NO_WRAP);
    }
    private String decrypt(String text)throws Exception {
        if(text.isEmpty())return "";String[] parts=text.split(":",2);
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),"UTF-8");
    }
    /** Accepts http(s) relays. Path rules mirror the desktop provider: /v1, base URL or full endpoint. */
    static URI endpoint(String value,String mode)throws Exception {
        URI u=new URI(value.trim());String host=u.getHost();
        String scheme=u.getScheme()==null?"":u.getScheme().toLowerCase(Locale.ROOT);
        if(host==null||host.isEmpty()||u.getUserInfo()!=null||u.getQuery()!=null||u.getFragment()!=null||!(scheme.equals("https")||scheme.equals("http")))throw new IOException("语音 API 须为不含账号或查询参数的 HTTP(S) 地址");
        String path=u.getPath()==null?"":u.getPath().replaceAll("/+$","");
        path=path.replaceAll("/chat/completions$","");
        if("openai".equals(mode)){
            if(!path.endsWith("/audio/speech"))path=(path.isEmpty()?"/v1":path)+"/audio/speech";
        }else if("gpt-sovits".equals(mode)){
            if(!path.endsWith("/tts"))path=path.equals("/v1")||path.isEmpty()?"/tts":path+"/tts";
        }else{
            if(!path.endsWith("/api/tts"))path=path.equals("/v1")||path.isEmpty()?"/api/tts":path+"/api/tts";
        }
        return new URI(scheme,null,host,u.getPort(),path,null,null);
    }
    private static String authority(String value,String mode)throws Exception{URI u=endpoint(value,mode);int port=u.getPort()<0?(u.getScheme().equals("https")?443:80):u.getPort();return u.getHost().toLowerCase(Locale.ROOT)+":"+port;}
    synchronized JSONObject visible()throws Exception {
        String channel=prefs.getString("channel","cloud"),mode=prefs.getString("mode","openai"),url=prefs.getString("url",""),model=prefs.getString("model",""),voice=prefs.getString("voice","");
        boolean ready;
        if(channel.equals("local")){ready=LocalSpeech.supported();LocalSpeech.warm();}
        else ready=channel.equals("custom")&&!url.isEmpty()&&(mode.equals("openai")?!model.isEmpty()&&!voice.isEmpty():mode.equals("gpt-sovits")?!prefs.getString("referenceAudio","").isEmpty():true);
        return new JSONObject().put("channel",channel).put("mode",mode).put("url",url).put("model",model).put("voice",voice).put("speed",prefs.getString("speed","1")).put("referenceAudio",prefs.getString("referenceAudio","")).put("referenceText",prefs.getString("referenceText","")).put("referenceLanguage",prefs.getString("referenceLanguage","ja")).put("textLanguage",prefs.getString("textLanguage","ja")).put("hasApiKey",!prefs.getString("encryptedKey","").isEmpty()).put("ready",ready);
    }
    synchronized JSONObject save(JSONObject patch)throws Exception {
        java.util.Iterator<String> keys=patch.keys();while(keys.hasNext())if(!java.util.Arrays.asList("channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage","apiKey").contains(keys.next()))throw new IOException("语音通道设置无效");
        if(patch.length()==1&&patch.has("channel")){
            String channel=field(patch,"channel",64);
            if(!channel.equals("cloud")&&!channel.equals("custom")&&!channel.equals("local"))throw new IOException("通道无效");
            if(!prefs.edit().putString("channel",channel).commit())throw new IOException("语音通道保存失败");
            if(channel.equals("local"))LocalSpeech.warm();
            return visible();
        }
        JSONObject next=visible();
        for(String name:new String[]{"channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage"})if(patch.has(name))next.put(name,field(patch,name,name.equals("referenceAudio")?2048:name.equals("referenceText")?4000:200));
        String channel=next.getString("channel"),mode=next.getString("mode"),url=next.getString("url");
        if(!java.util.Arrays.asList("cloud","custom","local").contains(channel)||!java.util.Arrays.asList("openai","gpt-sovits","plana").contains(mode))throw new IOException("通道或模式无效");
        if(!url.isEmpty())endpoint(url,mode);
        double speed=1;try{speed=Double.parseDouble(next.getString("speed"));}catch(Exception ignored){}
        if(Double.isNaN(speed)||Double.isInfinite(speed)||speed<0.1||speed>3)throw new IOException("语速须为 0.1 到 3 之间的数字");
        String old=prefs.getString("url",""),encrypted=prefs.getString("encryptedKey","");
        if(!encrypted.isEmpty()&&!url.isEmpty()&&!old.isEmpty()&&!authority(old,prefs.getString("mode","openai")).equals(authority(url,mode))&&!patch.has("apiKey"))throw new IOException("切换服务商时请重新填写或清除 Key");
        if(patch.has("apiKey"))encrypted=encrypt(field(patch,"apiKey",4000));
        SharedPreferences.Editor edit=prefs.edit();
        for(String name:new String[]{"channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage"})edit.putString(name,next.getString(name));
        if(!edit.putString("encryptedKey",encrypted).commit())throw new IOException("语音通道保存失败");
        if(channel.equals("local"))LocalSpeech.warm();
        return visible();
    }
    private String field(JSONObject patch,String name,int max)throws Exception{Object raw=patch.get(name);if(!(raw instanceof String))throw new IOException("配置格式无效");String s=((String)raw).trim();if(s.length()>max||s.matches("(?s).*[\\x00-\\x1f\\x7f].*"))throw new IOException("配置格式无效");return s;}
    synchronized JSONObject models(JSONObject patch)throws Exception {
        String url=patch.has("url")?field(patch,"url",2048):prefs.getString("url","");
        String token;
        if(patch.has("apiKey"))token=field(patch,"apiKey",4000);
        else{try{token=decrypt(prefs.getString("encryptedKey",""));}catch(Exception e){throw new IOException("API Key 无法解密，请重新填写");}}
        if(url.isEmpty())throw new IOException("请先填写语音 API 地址");
        return ModelList.fetch(url,token,"语音通道");
    }
    private HttpURLConnection open(URI uri)throws Exception {
        HttpURLConnection c=(HttpURLConnection)uri.toURL().openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(120000);c.setRequestMethod("POST");c.setDoOutput(true);
        c.setRequestProperty("Content-Type","application/json; charset=utf-8");
        c.setRequestProperty("Accept","audio/*, application/json");
        c.setRequestProperty("Accept-Encoding","identity");
        c.setRequestProperty("User-Agent","PlanaAlive-Android/"+PetSession.VERSION);
        String token;try{token=decrypt(prefs.getString("encryptedKey",""));}catch(Exception e){throw new IOException("API Key 无法解密，请重新填写");}
        if(!token.isEmpty())c.setRequestProperty("Authorization","Bearer "+token);return c;
    }
    synchronized JSONObject speak(String text)throws Exception {
        String channel=prefs.getString("channel","cloud");
        if(text==null||text.trim().isEmpty()||text.length()>12000)throw new IOException("语音文本无效");
        if(channel.equals("local"))return LocalSpeech.speak(text);
        if(!channel.equals("custom"))throw new IOException("当前未使用自定义语音通道");
        String mode=prefs.getString("mode","openai");
        JSONObject body=new JSONObject();
        if(mode.equals("openai")){body.put("model",prefs.getString("model",""));body.put("voice",prefs.getString("voice",""));body.put("input",text);body.put("response_format","wav");}
        else if(mode.equals("gpt-sovits")){double speed=1;try{speed=Double.parseDouble(prefs.getString("speed","1"));}catch(Exception ignored){}body.put("text",text);body.put("text_lang",prefs.getString("textLanguage","ja"));body.put("ref_audio_path",prefs.getString("referenceAudio",""));body.put("prompt_text",prefs.getString("referenceText",""));body.put("prompt_lang",prefs.getString("referenceLanguage","ja"));body.put("speed_factor",speed);body.put("media_type","wav");body.put("streaming_mode",false);body.put("text_split_method","cut5");}
        else{body.put("text",text);}
        byte[] bytes=body.toString().getBytes("UTF-8");
        URI target=endpoint(prefs.getString("url",""),mode);HttpURLConnection c=open(target);Set<String> tried=new HashSet<String>();
        for(int attempt=0;attempt<6;attempt++){
            tried.add(target.toString());
            if(attempt>0)c=open(target);
            c.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream out=c.getOutputStream()){out.write(bytes);}
            int status=c.getResponseCode();
            if(status==200){
                byte[] audio=readAudio(c);String mime=mime(audio);
                if(mime.isEmpty())throw new IOException("语音回复不是有效的音频（支持 WAV、MP3、OGG）");
                return new JSONObject().put("audio",Base64.encodeToString(audio,Base64.NO_WRAP)).put("mime",mime);
            }
            String detail=errorDetail(c);
            String location=c.getHeaderField("Location");
            if(location!=null&&!location.isEmpty()){
                try{URI next=target.resolve(location);String scheme=next.getScheme()==null?"":next.getScheme().toLowerCase(Locale.ROOT);
                    if(next.getHost()!=null&&(scheme.equals("http")||scheme.equals("https"))&&!tried.contains(next.toString())){target=next;c.disconnect();continue;}}catch(Exception ignored){}
            }
            if(status==404){
                URI next=fallback(target,mode,tried);
                if(next!=null){target=next;c.disconnect();continue;}
            }
            throw new IOException(describe(status,detail));
        }
        throw new IOException("语音通道重定向或地址尝试次数过多，请检查接口地址");
    }
    private static URI fallback(URI target,String mode,Set<String> tried){
        String path=target.getPath()==null?"":target.getPath();
        String base=path;
        for(String suffix:new String[]{"/audio/speech","/api/tts","/tts"}){
            if(path.endsWith(suffix)){base=path.substring(0,path.length()-suffix.length());break;}
        }
        List<String> candidates=new ArrayList<String>();
        if(mode.equals("openai")){candidates.add("/v1/audio/speech");candidates.add("/audio/speech");}
        else if(mode.equals("gpt-sovits")){candidates.add("/tts");}
        else{candidates.add("/api/tts");}
        if(!base.isEmpty()&&!base.equals("/v1")){if(mode.equals("openai"))candidates.add(base+"/audio/speech");else if(mode.equals("gpt-sovits"))candidates.add(base+"/tts");else candidates.add(base+"/api/tts");}
        for(String candidate:candidates)try{
            URI u=new URI(target.getScheme(),null,target.getHost(),target.getPort(),candidate,null,null);
            if(!tried.contains(u.toString()))return u;
        }catch(Exception ignored){}
        return null;
    }
    private static byte[] readAudio(HttpURLConnection c)throws Exception {
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
        try(InputStream in=c.getInputStream()){while((n=in.read(buffer))!=-1){if(out.size()+n>20000000)throw new IOException("语音回复过大");out.write(buffer,0,n);}}
        return out.toByteArray();
    }
    private static String mime(byte[] a){
        if(a.length>=12&&a[0]=='R'&&a[1]=='I'&&a[2]=='F'&&a[3]=='F'&&a[8]=='W'&&a[9]=='A'&&a[10]=='V'&&a[11]=='E')return "audio/wav";
        if(a.length>=4&&a[0]=='O'&&a[1]=='g'&&a[2]=='g'&&a[3]=='S')return "audio/ogg";
        if(a.length>=3&&a[0]=='I'&&a[1]=='D'&&a[2]=='3')return "audio/mpeg";
        if(a.length>=2&&(a[0]&0xFF)==0xFF&&(a[1]&0xE0)==0xE0)return "audio/mpeg";
        return "";
    }
    private static String errorDetail(HttpURLConnection c){
        try(InputStream in=c.getErrorStream()){
            if(in==null)return "";
            ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[4096];int n,total=0;
            while((n=in.read(buffer))!=-1&&total<8192){out.write(buffer,0,n);total+=n;}
            return extractMessage(new String(out.toByteArray(),"UTF-8").trim());
        }catch(Exception e){return "";}
    }
    private static String extractMessage(String text){
        if(text.isEmpty())return "";
        try{
            JSONObject json=new JSONObject(text);Object error=json.opt("error");
            if(error instanceof JSONObject){String m=((JSONObject)error).optString("message","");if(!m.isEmpty())return clip(m);}
            if(error instanceof String)return clip((String)error);
            for(String key:new String[]{"message","msg","detail","error_msg"}){String m=json.optString(key,"");if(!m.isEmpty())return clip(m);}
        }catch(Exception ignored){}
        return clip(text);
    }
    private static String clip(String text){String s=text.replaceAll("\\s+"," ").trim();return s.length()>160?s.substring(0,160)+"…":s;}
    private static String describe(int status,String detail){
        String hint=status==401||status==403?"（请检查 API Key 是否正确、是否有该语音模型权限）":status==404?"（请检查接口地址；OpenAI 兼容语音通常填 https://域名 或 https://域名/v1）":status==429?"（请求过于频繁或额度不足）":status>=500?"（中转站或服务商暂时不可用，请稍后重试）":"";
        return "语音通道返回 HTTP "+status+(detail.isEmpty()?"":"："+detail)+hint;
    }
}
