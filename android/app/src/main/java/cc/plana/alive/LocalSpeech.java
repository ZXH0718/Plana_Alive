package cc.plana.alive;

import android.content.Context;
import android.content.res.AssetManager;
import android.util.Base64;
import android.util.Log;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.Charset;

/**
 * On-device GPT-SoVITS v2 speech: the ONNX bundle ships in assets/speech and runs through
 * libplana_speech_jni.so (Rust/ONNX Runtime, global thread pool shared across sessions).
 * The bundle is copied to filesDir/speech once per bundle version; the model stays loaded for
 * the life of the process (warmed in the background before the first utterance).
 */
final class LocalSpeech {
    static final String BUNDLE_VERSION = "plana-voice-v2-20261219";
    static final String REFERENCE_TEXT = "ここで先生の様々なお仕事を 進行できます。";
    static final int SAMPLE_RATE = 32000;
    private static final String TAG = "PlanaSpeech";
    private static final long REQUIRED_SPACE = 1700L * 1024 * 1024;
    private static final Object LOCK = new Object();
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static Context app;
    private static boolean loadAttempted, libraryReady, warming;
    private static volatile long model, copied, total;
    private static volatile String state = "idle", message = "";

    private LocalSpeech() {}

    private static native long initModel(String g2pW, String g2pEn, String vits, String ssl, String t2sEncoder, String t2sFsDecoder, String t2sSDecoder, String bert, String sv);
    private static native boolean processReference(long handle, String refAudio, String refText, long language);
    private static native float[] synthesize(long handle, String text, long language);
    private static native void freeModel(long handle);

    static void attach(Context context) {
        app = context.getApplicationContext();
    }

    /** True when this device carries the engine ABI and the bundled speech assets. */
    static boolean supported() {
        if (app == null) return false;
        boolean abi = false;
        for (String name : android.os.Build.SUPPORTED_ABIS) if ("arm64-v8a".equals(name)) { abi = true; break; }
        if (!abi) return false;
        try {
            String[] entries = app.getAssets().list("speech");
            return entries != null && entries.length > 0;
        } catch (IOException error) {
            return false;
        }
    }

    /** Progress of the first-time bundle copy / model load for the UI. */
    static JSONObject progress() {
        JSONObject value = new JSONObject();
        try {
            long bytes = copied, all = total;
            int percent = all > 0 ? (int) Math.max(0, Math.min(100, bytes * 100 / all)) : -1;
            value.put("state", state).put("copied", bytes).put("total", all).put("percent", percent).put("message", message).put("ready", model != 0);
        } catch (Exception ignored) {
        }
        return value;
    }

    private static void setState(String next, String text) {
        state = next;
        message = text == null ? "" : text;
    }

    /** Uncompressed size of the bundled speech assets, read from the APK index (no asset reads). */
    private static long bundleTotal() {
        long sum = 0;
        java.util.zip.ZipFile zip = null;
        try {
            zip = new java.util.zip.ZipFile(new File(app.getApplicationInfo().sourceDir));
            java.util.Enumeration<? extends java.util.zip.ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                java.util.zip.ZipEntry entry = entries.nextElement();
                if (!entry.isDirectory() && entry.getName().startsWith("assets/speech/") && entry.getSize() > 0) sum += entry.getSize();
            }
        } catch (Throwable ignored) {
        } finally {
            if (zip != null) try { zip.close(); } catch (Throwable ignored) {}
        }
        return sum;
    }

    /** Starts copying/loading the bundle on a background thread; safe to call repeatedly. */
    static void warm() {
        synchronized (LOCK) {
            if (model != 0 || warming || !supported()) return;
            warming = true;
        }
        Thread thread = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    synchronized (LOCK) { ensureModelLocked(); }
                } catch (Throwable error) {
                    Log.w(TAG, "local speech warm-up failed", error);
                } finally {
                    synchronized (LOCK) { warming = false; }
                }
            }
        }, "plana-speech-warm");
        thread.setDaemon(true);
        thread.start();
    }

    /** Synthesizes text (auto language) and returns {audio: base64 WAV, mime: audio/wav}. */
    static JSONObject speak(String text) throws Exception {
        if (!supported()) throw new IOException("此设备暂不支持本机离线语音");
        float[] samples;
        synchronized (LOCK) {
            long handle = ensureModelLocked();
            try {
                samples = synthesize(handle, text, 0);
            } catch (Throwable error) {
                throw new IOException("本地语音合成失败：" + message(error));
            }
        }
        if (samples == null || samples.length == 0) throw new IOException("本地语音合成没有返回音频");
        byte[] wav = wav(samples);
        return new JSONObject().put("audio", Base64.encodeToString(wav, Base64.NO_WRAP)).put("mime", "audio/wav");
    }

    private static long ensureModelLocked() throws IOException {
        if (model != 0) return model;
        try {
            if (!libraryReady) {
                if (loadAttempted) throw new IOException("本地语音引擎不可用");
                loadAttempted = true;
                try {
                    System.loadLibrary("c++_shared");
                    System.loadLibrary("onnxruntime");
                    System.loadLibrary("plana_speech_jni");
                    libraryReady = true;
                } catch (Throwable error) {
                    Log.w(TAG, "local speech native libraries unavailable", error);
                    throw new IOException("本地语音引擎不可用：" + message(error));
                }
            }
            File dir = ensureBundleLocked();
            setState("loading", "正在加载本机语音模型（首次需要一些时间）…");
            long handle = initModel(
                    new File(dir, "g2pW.onnx").getPath(),
                    new File(dir, "g2p_en").getPath(),
                    new File(dir, "vits.onnx").getPath(),
                    new File(dir, "ssl.onnx").getPath(),
                    new File(dir, "t2s_encoder.onnx").getPath(),
                    new File(dir, "t2s_fs_decoder.onnx").getPath(),
                    new File(dir, "t2s_s_decoder.onnx").getPath(),
                    new File(dir, "bert.onnx").getPath(),
                    "");
            if (handle == 0) throw new IOException("本地语音模型加载失败");
            boolean reference;
            try {
                reference = processReference(handle, new File(dir, "ref.wav").getPath(), REFERENCE_TEXT, 0);
            } catch (Throwable error) {
                freeModel(handle);
                throw new IOException("本地语音参考音频处理失败：" + message(error));
            }
            if (!reference) {
                freeModel(handle);
                throw new IOException("本地语音参考音频处理失败");
            }
            model = handle;
            setState("ready", "本机离线语音已就绪");
            return model;
        } catch (IOException error) {
            setState("error", error.getMessage());
            throw error;
        } catch (Throwable error) {
            IOException wrapped = new IOException("本地语音模型加载失败：" + message(error));
            setState("error", wrapped.getMessage());
            throw wrapped;
        }
    }

    /** Copies assets/speech to filesDir/speech when the bundled version changed. */
    private static File ensureBundleLocked() throws IOException {
        File dir = new File(app.getFilesDir(), "speech");
        if (BUNDLE_VERSION.equals(readText(new File(dir, "bundle.version")))) return dir;
        File base = app.getFilesDir();
        if (base.getUsableSpace() < REQUIRED_SPACE) throw new IOException("存储空间不足：本机语音需要约 1.7GB 可用空间");
        copied = 0;
        total = bundleTotal();
        setState("copying", "正在复制本机语音模型（首次约 1.5GB）…");
        delete(dir);
        try {
            copyAssets(app.getAssets(), "speech", dir);
        } catch (IOException error) {
            delete(dir);
            throw new IOException("本机语音模型复制失败：" + message(error));
        }
        if (!BUNDLE_VERSION.equals(readText(new File(dir, "bundle.version")))) {
            delete(dir);
            throw new IOException("本机语音模型不完整，请重新安装应用");
        }
        return dir;
    }

    private static void copyAssets(AssetManager assets, String path, File targetDir) throws IOException {
        String[] names = assets.list(path);
        if (names == null || names.length == 0) return;
        if (!targetDir.isDirectory() && !targetDir.mkdirs()) throw new IOException("无法创建目录 " + targetDir);
        for (String name : names) {
            String child = path + "/" + name;
            String[] kids = assets.list(child);
            if (kids != null && kids.length > 0) copyAssets(assets, child, new File(targetDir, name));
            else copyAsset(assets, child, new File(targetDir, name));
        }
    }

    private static void copyAsset(AssetManager assets, String path, File out) throws IOException {
        InputStream in = assets.open(path);
        try {
            byte[] buffer = new byte[8388608];
            int count;
            FileOutputStream stream = new FileOutputStream(out);
            try {
                while ((count = in.read(buffer)) > 0) { stream.write(buffer, 0, count); copied += count; }
            } finally {
                stream.close();
            }
        } finally {
            in.close();
        }
    }

    private static String readText(File file) {
        if (!file.isFile()) return "";
        FileInputStream in = null;
        try {
            in = new FileInputStream(file);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[256];
            int count;
            while ((count = in.read(buffer)) > 0) out.write(buffer, 0, count);
            return new String(out.toByteArray(), UTF8).trim();
        } catch (IOException error) {
            return "";
        } finally {
            if (in != null) try { in.close(); } catch (IOException ignored) {}
        }
    }

    private static void delete(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) for (File child : children) delete(child);
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }

    private static byte[] wav(float[] samples) {
        int data = samples.length * 2;
        ByteBuffer buffer = ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN);
        buffer.put("RIFF".getBytes(UTF8));
        buffer.putInt(36 + data);
        buffer.put("WAVEfmt ".getBytes(UTF8));
        buffer.putInt(16);
        buffer.putShort((short) 1);
        buffer.putShort((short) 1);
        buffer.putInt(SAMPLE_RATE);
        buffer.putInt(SAMPLE_RATE * 2);
        buffer.putShort((short) 2);
        buffer.putShort((short) 16);
        buffer.put("data".getBytes(UTF8));
        buffer.putInt(data);
        for (float sample : samples) {
            float value = Float.isNaN(sample) ? 0 : Math.max(-1f, Math.min(1f, sample));
            buffer.putShort((short) Math.round(value * 32767f));
        }
        return buffer.array();
    }

    private static String message(Throwable error) {
        String text = error.getMessage();
        return text == null || text.trim().isEmpty() ? error.getClass().getSimpleName() : text;
    }
}
