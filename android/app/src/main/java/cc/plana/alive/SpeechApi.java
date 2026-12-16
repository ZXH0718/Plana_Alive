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
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Independent speech provider (OpenAI Audio Speech / GPT-SoVITS / project TTS). Key stays on device. */
final class SpeechApi {
    private final SharedPreferences prefs;
    SpeechApi(Context context){prefs=context.getSharedPreferences("speech-api",Context.MODE_PRIVATE);}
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
    static URI endpoint(String value,String mode)throws Exception {
        URI u=new URI(value);String host=u.getHost();
        boolean loopback="localhost".equalsIgnoreCase(host)||"127.0.0.1".equals(host)||"[::1]".equals(host)||"::1".equals(host);
        if(host==null||u.getUserInfo()!=null||u.getQuery()!=null||u.getFragment()!=null||!("https".equals(u.getScheme())||("http".equals(u.getScheme())&&loopback)))throw new IOException("语音 API 须为 HTTPS 地址；本机回环服务可用 HTTP");
        String path=u.getPath()==null?"":u.getPath().replaceAll("/+$","");
        path=path.replaceAll("/chat/completions$","");
        if("openai".equals(mode)){
            if(!path.endsWith("/audio/speech"))path=(path.isEmpty()?"/v1":path)+"/audio/speech";
        }else if("gpt-sovits".equals(mode)){
            if(!path.endsWith("/tts"))path=path.equals("/v1")||path.isEmpty()?"/tts":path+"/tts";
        }else{
            if(!path.endsWith("/api/tts"))path=path.equals("/v1")||path.isEmpty()?"/api/tts":path+"/api/tts";
        }
        return new URI(u.getScheme(),null,host,u.getPort(),path,null,null);
    }
    private static String origin(String value,String mode)throws Exception{URI u=endpoint(value,mode);return u.getScheme()+"://"+u.getHost()+":"+(u.getPort()<0?(u.getScheme().equals("https")?443:80):u.getPort());}
    synchronized JSONObject visible()throws Exception {
        String channel=prefs.getString("channel","cloud"),mode=prefs.getString("mode","openai"),url=prefs.getString("url",""),model=prefs.getString("model",""),voice=prefs.getString("voice","");
        boolean ready=channel.equals("custom")&&!url.isEmpty()&&(mode.equals("openai")?!model.isEmpty()&&!voice.isEmpty():mode.equals("gpt-sovits")?!prefs.getString("referenceAudio","").isEmpty():true);
        return new JSONObject().put("channel",channel).put("mode",mode).put("url",url).put("model",model).put("voice",voice).put("speed",prefs.getString("speed","1")).put("referenceAudio",prefs.getString("referenceAudio","")).put("referenceText",prefs.getString("referenceText","")).put("referenceLanguage",prefs.getString("referenceLanguage","ja")).put("textLanguage",prefs.getString("textLanguage","ja")).put("hasApiKey",!prefs.getString("encryptedKey","").isEmpty()).put("ready",ready);
    }
    synchronized JSONObject save(JSONObject patch)throws Exception {
        java.util.Iterator<String> keys=patch.keys();while(keys.hasNext())if(!java.util.Arrays.asList("channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage","apiKey").contains(keys.next()))throw new IOException("语音通道设置无效");
        JSONObject next=visible();
        for(String name:new String[]{"channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage"})if(patch.has(name))next.put(name,field(patch,name,name.equals("referenceAudio")?2048:name.equals("referenceText")?4000:200));
        String channel=next.getString("channel"),mode=next.getString("mode"),url=next.getString("url");
        if(!java.util.Arrays.asList("cloud","custom").contains(channel)||!java.util.Arrays.asList("openai","gpt-sovits","plana").contains(mode))throw new IOException("通道或模式无效");
        if(!url.isEmpty())endpoint(url,mode);
        if(channel.equals("custom")&&url.isEmpty())throw new IOException("请填写语音 API 地址");
        if(channel.equals("custom")&&mode.equals("openai")&&(next.getString("model").isEmpty()||next.getString("voice").isEmpty()))throw new IOException("请填写模型和音色");
        if(channel.equals("custom")&&mode.equals("gpt-sovits")&&next.getString("referenceAudio").isEmpty())throw new IOException("请填写参考音频路径");
        String old=prefs.getString("url",""),encrypted=prefs.getString("encryptedKey","");
        if(!encrypted.isEmpty()&&!url.isEmpty()&&!old.isEmpty()&&!origin(old,prefs.getString("mode","openai")).equals(origin(url,mode))&&!patch.has("apiKey"))throw new IOException("切换服务商时请重新填写或清除 Key");
        if(patch.has("apiKey"))encrypted=encrypt(field(patch,"apiKey",4000));
        SharedPreferences.Editor edit=prefs.edit();
        for(String name:new String[]{"channel","mode","url","model","voice","speed","referenceAudio","referenceText","referenceLanguage","textLanguage"})edit.putString(name,next.getString(name));
        if(!edit.putString("encryptedKey",encrypted).commit())throw new IOException("语音通道保存失败");
        return visible();
    }
    private String field(JSONObject patch,String name,int max)throws Exception{Object raw=patch.get(name);if(!(raw instanceof String))throw new IOException("配置格式无效");String s=((String)raw).trim();if(s.length()>max||s.matches("(?s).*[\\x00-\\x1f\\x7f].*"))throw new IOException("配置格式无效");return s;}
    synchronized JSONObject speak(String text)throws Exception {
        if(!prefs.getString("channel","cloud").equals("custom"))throw new IOException("当前未使用自定义语音通道");
        if(text==null||text.trim().isEmpty()||text.length()>12000)throw new IOException("语音文本无效");
        String mode=prefs.getString("mode","openai");
        HttpURLConnection c=(HttpURLConnection)endpoint(prefs.getString("url",""),mode).toURL().openConnection();
        c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(120000);c.setRequestMethod("POST");c.setDoOutput(true);
        c.setRequestProperty("Content-Type","application/json; charset=utf-8");
        String token;try{token=decrypt(prefs.getString("encryptedKey",""));}catch(Exception e){throw new IOException("API Key 无法解密，请重新填写");}
        if(!token.isEmpty())c.setRequestProperty("Authorization","Bearer "+token);
        JSONObject body=new JSONObject();
        if(mode.equals("openai")){body.put("model",prefs.getString("model",""));body.put("voice",prefs.getString("voice",""));body.put("input",text);body.put("response_format","wav");}
        else if(mode.equals("gpt-sovits")){body.put("text",text);body.put("text_lang",prefs.getString("textLanguage","ja"));body.put("ref_audio_path",prefs.getString("referenceAudio",""));body.put("prompt_text",prefs.getString("referenceText",""));body.put("prompt_lang",prefs.getString("referenceLanguage","ja"));body.put("speed_factor",Double.parseDouble(prefs.getString("speed","1")));body.put("media_type","wav");body.put("streaming_mode",false);body.put("text_split_method","cut5");}
        else{body.put("text",text);}
        byte[] bytes=body.toString().getBytes("UTF-8");c.setFixedLengthStreamingMode(bytes.length);
        try(OutputStream out=c.getOutputStream()){out.write(bytes);}
        int status=c.getResponseCode();if(status!=200)throw new IOException("语音通道返回 HTTP "+status+"，请检查配置");
        ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
        try(InputStream in=c.getInputStream()){while((n=in.read(buffer))!=-1){if(out.size()+n>20000000)throw new IOException("语音回复过大");out.write(buffer,0,n);}}
        byte[] audio=out.toByteArray();
        if(audio.length<44||audio[0]!='R'||audio[1]!='I'||audio[2]!='F'||audio[3]!='F'||audio[8]!='W'||audio[9]!='A'||audio[10]!='V'||audio[11]!='E')throw new IOException("语音回复不是有效的 WAV");
        return new JSONObject().put("audio",Base64.encodeToString(audio,Base64.NO_WRAP));
    }
}
