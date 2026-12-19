# 本机离线语音引擎（arm64-v8a）

本目录保存本机离线语音（GPT-SoVITS ONNX）的 JNI 桥接源码，供重新构建 `libplana_speech_jni.so`。

- `plana_speech_jni.rs` 改编自 [gpt-sovits-onnx-rs](https://github.com/bailu-dev/gpt-sovits-onnx-rs)（MIT License，Copyright (c) 2025 null-define）的 `examples/gpt_sovits_demo_jni.rs`，改动：
  - 新增出口 `synthesize(handle, text, language)`，固定采样参数（top_k 4、top_p 0.9、temperature 1.0、repetition_penalty 1.35、seed 42）只做文本合成；
  - `initModel` 开始前用 `ort::init_from("libonnxruntime.so")` 创建带全局线程池的 ORT 环境（intra 4、inter 1、不 spin），与 OnnxRuntime 的 `shared-ort-pool` 特性配合；
  - `initModel` 九个参数依次为 `g2pW.onnx`、`g2p_en` 目录、`vits.onnx`、`ssl.onnx`、`t2s_encoder.onnx`、`t2s_fs_decoder.onnx`、`t2s_s_decoder.onnx`、`bert.onnx`、`sv`（本语音包为空串）。

模型文件不提交到仓库；APK 中的 `assets/speech/` 与 `lib/arm64-v8a/` 由 `android/scripts/build.mjs` 打包。

## 重新构建 .so

1. 取 gpt-sovits-onnx-rs 源码，把 `plana_speech_jni.rs` 放进 `examples/`，并在 `Cargo.toml` 增加：

   ```toml
   [[example]]
   name = "plana_speech_jni"
   crate-type = ["cdylib"]
   required-features = ["jni"]
   ```

2. 需要 Rust stable（支持 edition 2024）、Android NDK r28c、`ort = 2.0.0-rc.13` 所需的 `libonnxruntime.so`（1.30.0，取自 `onnxruntime-android-1.30.0.aar` 的 `jni/arm64-v8a/`）与 `libc++_shared.so`（同一 AAR），以及 `libclang.dll`（`pip install libclang` 提供）。环境变量要点：
   - `CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER`、`CC_aarch64_linux_android`、`CXX_aarch64_linux_android`、`AR_aarch64_linux_android` 指向 NDK；
   - `ORT_LIB_LOCATION` 指向存放 `libonnxruntime.so` 的目录，`ORT_PREFER_DYNAMIC_LINK=1`；
   - `LIBCLANG_PATH` 指向 `libclang.dll` 所在目录，`BINDGEN_EXTRA_CLANG_ARGS` 加 NDK sysroot 与 aarch64 头文件；
   - `RUSTFLAGS` 加 `-C target-cpu=generic -C link-arg=-Wl,-z,max-page-size=16384`（android 16KB 页对齐）；
   - Windows 宿主需要 `dlltool`、`gcc`：可用 MinGW-w64（Ubuntu 版 gcc 即可作为宿主 C 编译器），并把 `TMP`/`TEMP` 指到可写目录。
3. 构建：

   ```powershell
   cargo build --target aarch64-linux-android --release --features jni,shared-ort-pool --example plana_speech_jni
   ```

   产物 `target/aarch64-linux-android/release/examples/libplana_speech_jni.so`，连同 `libonnxruntime.so`、`libc++_shared.so` 放到 `android/native/arm64-v8a/`。

## 语音包来源

`android/speech/`（构建时复制到 APK 的 `assets/speech/`）由以下文件组成：

- `bert.onnx`、`g2pW.onnx`、`ssl.onnx`、`vits.onnx`、`t2s_encoder.onnx`、`t2s_fs_decoder.onnx`、`t2s_s_decoder.onnx`：由 GPT-SoVITS v2Pro 语音包（`Plana-e15(1).ckpt`、`Plana_e16_s208(1).pth`）导出为 ONNX，再用 gpt-sovits-onnx-rs 的 `scripts/optimize_aio.py --profile mobile` 优化得到（bert / g2pW / t2s_fs_decoder 为动态 INT8，t2s_s_decoder 的步骤投影为 INT4 MatMulNBits，vits 保持 FP32）；
- `g2p_en/`：英文 G2P 的 `encoder_model.onnx`、`decoder_model.onnx`（约 16MB）；
- `g2p_ja/`：日语前端词典，来自 [jpreprocess naist-jdic-jpreprocess v0.15.0](https://github.com/jpreprocess/jpreprocess/releases/tag/v0.15.0)（`dict.da`、`dict.vals`、`dict.words`、`dict.wordsidx`、`matrix.mtx`、`metadata.json`、`char_def.bin`、`unk.bin`）；除日文外其他语言不需要该目录；
- `ref.wav`：参考音频（说话人音色克隆用），当前为 `New_NP0035_Work_Talk_1.wav`；
- `bundle.version`：`plana-voice-v2-20261219`。

ONNX 导出与量化脚本见 gpt-sovits-onnx-rs 的 `scripts/`（`01_clone.sh` 至 `05_export.sh`、`optimize_aio.py`、`validate_bundle.py`）。

MIT 许可与版权归属见上游 LICENSE。
