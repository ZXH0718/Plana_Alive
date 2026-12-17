package cc.plana.alive;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** Fetches an OpenAI-compatible /models list (relays included). */
final class ModelList {
    static JSONObject fetch(String url,String apiKey,String label)throws Exception {
        URI chat=CustomApi.endpoint(url);
        String path=chat.getPath()==null?"":chat.getPath();
        String base=path.endsWith("/chat/completions")?path.substring(0,path.length()-"/chat/completions".length()):path;
        if(base.isEmpty())base="/v1";
        URI target=new URI(chat.getScheme(),null,chat.getHost(),chat.getPort(),base+"/models",null,null);
        Set<String> tried=new HashSet<String>();
        for(int attempt=0;attempt<5;attempt++){
            tried.add(target.toString());
            HttpURLConnection c=(HttpURLConnection)target.toURL().openConnection();
            c.setInstanceFollowRedirects(false);c.setConnectTimeout(12000);c.setReadTimeout(30000);c.setRequestMethod("GET");
            c.setRequestProperty("Accept","application/json");
            c.setRequestProperty("Accept-Encoding","identity");
            c.setRequestProperty("User-Agent","PlanaAlive-Android/"+PetSession.VERSION);
            if(apiKey!=null&&!apiKey.isEmpty())c.setRequestProperty("Authorization","Bearer "+apiKey);
            int status=c.getResponseCode();
            if(status==200){
                ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[8192];int n;
                try(InputStream in=c.getInputStream()){while((n=in.read(buffer))!=-1){if(out.size()+n>262144)throw new IOException(label+" 返回的模型列表过大");out.write(buffer,0,n);}}
                return parse(new String(out.toByteArray(),"UTF-8"),label);
            }
            String detail=errorDetail(c);
            String location=c.getHeaderField("Location");
            if(location!=null&&!location.isEmpty()){
                try{URI next=target.resolve(location);String scheme=next.getScheme()==null?"":next.getScheme().toLowerCase(Locale.ROOT);
                    if(next.getHost()!=null&&(scheme.equals("http")||scheme.equals("https"))&&!tried.contains(next.toString())){target=next;c.disconnect();continue;}}catch(Exception ignored){}
            }
            if(status==400||status==404||status==405){
                URI next=fallback(chat,tried);
                if(next!=null){target=next;c.disconnect();continue;}
            }
            String authHint=(apiKey==null||apiKey.isEmpty())?"；未填写 API Key，若中转站需要 Key 请填写后重试":"";
            throw new IOException(label+" 获取模型列表失败：HTTP "+status+"（GET "+target+"）"+(detail.isEmpty()?"":"："+detail)+authHint);
        }
        throw new IOException(label+" 获取模型列表失败：地址尝试次数过多");
    }
    private static URI fallback(URI chat,Set<String> tried){
        List<String> candidates=new ArrayList<String>();
        candidates.add("/v1/models");candidates.add("/models");
        String path=chat.getPath()==null?"":chat.getPath();
        String base=path.endsWith("/chat/completions")?path.substring(0,path.length()-"/chat/completions".length()):path;
        if(!base.isEmpty()&&!base.equals("/v1"))candidates.add(base+"/models");
        for(String candidate:candidates)try{
            URI u=new URI(chat.getScheme(),null,chat.getHost(),chat.getPort(),candidate,null,null);
            if(!tried.contains(u.toString()))return u;
        }catch(Exception ignored){}
        return null;
    }
    private static JSONObject parse(String text,String label)throws Exception {
        JSONObject json;
        try{json=new JSONObject(text);}catch(Exception e){throw new IOException(label+" 返回了非 JSON 的模型列表");}
        JSONArray data=json.optJSONArray("data");if(data==null)data=json.optJSONArray("models");
        JSONArray models=new JSONArray();
        if(data!=null){
            for(int i=0;i<data.length();i++){
                Object item=data.opt(i);String id=null;
                if(item instanceof String)id=(String)item;
                else if(item instanceof JSONObject){JSONObject o=(JSONObject)item;id=o.optString("id","");if(id.isEmpty())id=o.optString("name","");}
                if(id!=null&&!id.isEmpty()&&id.length()<=200)models.put(id);
            }
        }else{Object single=json.opt("id");if(single instanceof String)models.put(single);}
        if(models.length()==0)throw new IOException(label+" 没有返回可用模型");
        return new JSONObject().put("models",models);
    }
    private static String errorDetail(HttpURLConnection c){
        try(InputStream in=c.getErrorStream()){
            if(in==null)return "";
            ByteArrayOutputStream out=new ByteArrayOutputStream();byte[] buffer=new byte[4096];int n,total=0;
            while((n=in.read(buffer))!=-1&&total<8192){out.write(buffer,0,n);total+=n;}
            String text=new String(out.toByteArray(),"UTF-8").trim();
            if(text.isEmpty())return "";
            try{
                JSONObject json=new JSONObject(text);Object error=json.opt("error");
                if(error instanceof JSONObject){String m=((JSONObject)error).optString("message","");if(!m.isEmpty())return clip(m);}
                if(error instanceof String)return clip((String)error);
                for(String key:new String[]{"message","msg","detail","error_msg"}){String m=json.optString(key,"");if(!m.isEmpty())return clip(m);}
            }catch(Exception ignored){}
            return clip(text);
        }catch(Exception e){return "";}
    }
    private static String clip(String text){String s=text.replaceAll("\\s+"," ").trim();return s.length()>160?s.substring(0,160)+"…":s;}
}
