package cc.plana.alive;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import org.json.JSONObject;
import org.vosk.LibVosk;
import org.vosk.LogLevel;
import org.vosk.Model;
import org.vosk.Recognizer;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** On-device speech recognition: 16 kHz mono PCM from AudioRecord into a Vosk model. */
final class Asr {
    static final int SAMPLE_RATE = 16000;
    private final Context context;
    private volatile String state = "idle"; // idle | loading | recording | done | error | denied
    private volatile String partial = "", utterance = "", error = "";
    private volatile int level = 0;
    private volatile long startedAt = 0;
    private volatile boolean stopping = false, cancelled = false;
    private volatile Model model;
    private volatile Recognizer recognizer;
    private volatile AudioRecord recorder;
    private volatile Thread worker;
    private final Object gate = new Object();
    private final Object modelGate = new Object();

    Asr(Context c) { context = c.getApplicationContext(); }

    boolean permitted() {
        return Build.VERSION.SDK_INT < 23 || context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    void start() {
        if (!permitted()) { state = "denied"; error = "未获麦克风权限，请在系统设置中允许本应用使用麦克风。"; return; }
        synchronized (gate) {
            if (worker != null) return;
            state = "loading"; error = ""; partial = ""; utterance = ""; level = 0;
            stopping = false; cancelled = false; startedAt = System.currentTimeMillis();
            Thread thread = new Thread(this::run, "plana-asr");
            thread.setDaemon(true); worker = thread; thread.start();
        }
    }

    void stop() {
        synchronized (gate) { if (worker != null) stopping = true; }
    }

    void cancel() {
        synchronized (gate) { if (worker != null) { cancelled = true; stopping = true; } }
    }

    String poll() {
        try {
            JSONObject value = new JSONObject();
            value.put("state", state); value.put("partial", partial); value.put("utterance", utterance);
            value.put("error", error); value.put("level", level); value.put("model", model != null);
            value.put("duration", "recording".equals(state) && startedAt > 0 ? System.currentTimeMillis() - startedAt : 0);
            return value.toString();
        } catch (Exception e) { return "{}"; }
    }

    private void run() {
        try {
            Model loaded = ensureModel();
            if (cancelled || stopping) { state = cancelled ? "idle" : "done"; return; }
            Recognizer r = new Recognizer(loaded, SAMPLE_RATE);
            recognizer = r;
            AudioRecord record = createRecorder();
            if (record == null) throw new IOException("无法打开麦克风");
            recorder = record;
            state = "recording";
            record.startRecording();
            short[] buffer = new short[1600]; // 100 ms of 16 kHz PCM16
            int errors = 0;
            while (!cancelled) {
                int n = record.read(buffer, 0, buffer.length);
                if (n < 0) {
                    if (stopping) break;
                    if (++errors > 20) throw new IOException("麦克风读取失败（" + n + "）");
                    try { Thread.sleep(50); } catch (InterruptedException ignored) { break; }
                    continue;
                }
                if (n == 0) continue;
                errors = 0;
                long sum = 0;
                for (int i = 0; i < n; i++) { int v = buffer[i]; sum += (long) v * v; }
                level = (int) Math.min(100, Math.sqrt((double) sum / n) / 32.0);
                boolean endpoint = r.acceptWaveForm(buffer, n);
                partial = clean(r.getPartialResult());
                if (endpoint) {
                    String text = clean(r.getResult());
                    if (!text.isEmpty()) append(text);
                }
                if (stopping) break;
            }
            try { String last = clean(r.getFinalResult()); if (!last.isEmpty()) append(last); } catch (Exception ignored) {}
            partial = ""; level = 0;
            state = cancelled ? "idle" : "done";
        } catch (Throwable t) {
            error = t.getMessage() == null ? "语音识别失败" : t.getMessage();
            state = "error";
        } finally {
            if (recorder != null) { try { recorder.stop(); } catch (Exception ignored) {} try { recorder.release(); } catch (Exception ignored) {} }
            recorder = null;
            if (recognizer != null) { try { recognizer.close(); } catch (Exception ignored) {} }
            recognizer = null;
            synchronized (gate) { worker = null; }
        }
    }

    private void append(String text) {
        String merged = (utterance + text).replace(" ", "");
        utterance = merged;
    }

    private static String clean(String json) {
        if (json == null || json.isEmpty()) return "";
        try {
            JSONObject value = new JSONObject(json);
            String text = value.optString("partial", "");
            if (text.isEmpty()) text = value.optString("text", "");
            return text.replace(" ", "").replace("\n", "").trim();
        } catch (Exception e) { return ""; }
    }

    private AudioRecord createRecorder() {
        try {
            int min = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
            if (min <= 0) min = 3200 * 2;
            AudioRecord record = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(min, 3200 * 2));
            return record.getState() == AudioRecord.STATE_INITIALIZED ? record : null;
        } catch (Exception e) { return null; }
    }

    private Model ensureModel() throws IOException {
        synchronized (modelGate) {
            if (model != null) return model;
            LibVosk.setLogLevel(LogLevel.WARNINGS);
            File dir = new File(context.getFilesDir(), "asr");
            File marker = new File(dir, ".ready");
            if (!marker.exists() || !new File(dir, "am/final.mdl").exists() || !new File(dir, "graph/Gr.fst").exists()) {
                copyAssetDir(context.getAssets(), "asr", dir);
                marker.getParentFile().mkdirs();
                try (OutputStream out = new FileOutputStream(marker)) { out.write(1); }
            }
            model = new Model(dir.getAbsolutePath());
            return model;
        }
    }

    private static void copyAssetDir(AssetManager assets, String path, File target) throws IOException {
        String[] children = assets.list(path);
        if (children != null && children.length > 0) {
            if (!target.exists() && !target.mkdirs()) throw new IOException("无法创建语音模型目录");
            for (String child : children) copyAssetDir(assets, path + "/" + child, new File(target, child));
            return;
        }
        File parent = target.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) throw new IOException("无法创建语音模型目录");
        try (InputStream input = assets.open(path); OutputStream output = new FileOutputStream(target)) {
            byte[] buffer = new byte[8192]; int n;
            while ((n = input.read(buffer)) != -1) output.write(buffer, 0, n);
        }
    }
}
