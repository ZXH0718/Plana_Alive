# 第三方内容与权利说明

根目录的 [LICENSE](LICENSE) 适用于项目权利人有权许可的 PLANA ALIVE 原创代码，不重新许可第三方内容，也不授予第三方角色、商标、图像、音频或运行库的额外使用权。

本文件说明主要第三方内容的范围，不是完整的依赖许可证清单，也不是第三方授权证明。分发源码或构建产物时，应保留相应版权声明和许可文本，并遵守各项原始条款。

## 角色、图像与音频

本项目使用了与《蔚蓝档案 / Blue Archive》及普拉娜、阿罗娜相关的角色模型、纹理、图像、标识和音频。相关第三方权利归各自权利人所有，不能因本仓库采用 PolyForm Noncommercial 许可证而视为获得授权。

涉及的目录包括但不限于：

- `android/source/assets/`：角色骨骼、图集、纹理等。
- `android/source/voices/`：角色音频。
- `android/source/standby/` 与 `android/source/startup-*.png`：待机与启动画面资源。

同一目录可能同时包含项目原创代码与第三方素材，具体以文件内容、原始来源和相应声明为准。对第三方内容进行裁剪、重绘、合成或其他加工，不意味着本项目能够授予其全部权利。

## Spine 运行库

`android/source/vendor/spine-webgl.js` 为第三方 Spine 运行库，不适用本项目的 PolyForm Noncommercial 许可证。使用或分发该运行库时，须核实并遵守所使用版本对应的 Spine Runtimes 许可及相关要求；不能假定本项目的非商业许可同时覆盖该运行库。

官方许可参考：<https://github.com/EsotericSoftware/spine-runtimes/blob/4.2/LICENSE>。此链接供查找上游条款使用，不代表仓库中的运行库已经核对为该版本。

## 本机离线语音

Android 客户端 0.4.0 起的「本机离线语音」使用以下第三方内容，均不适用本项目的 PolyForm Noncommercial 许可证：

- [gpt-sovits-onnx-rs](https://github.com/bailu-dev/gpt-sovits-onnx-rs)（MIT License，Copyright (c) 2025 null-define）：`android/speech-engine/plana_speech_jni.rs` 改编自其示例 `examples/gpt_sovits_demo_jni.rs`，并用其 ONNX 导出与优化脚本生成随附语音模型；
- ONNX Runtime（MIT License）：随 APK 分发的 `libonnxruntime.so` 取自 `onnxruntime-android` 1.30.0；
- GPT-SoVITS（MIT License）模型权重，以及随附的英文 G2P 模型与 [jpreprocess](https://github.com/jpreprocess/jpreprocess) 日语词典（`g2p_ja/`，其发布包内含许可说明）。

语音模型与原生库不在本仓库中提交，仅随构建产物分发；使用与再分发须遵守各自上游许可及模型说明。

## 本机离线语音识别

Android 客户端 0.4.6 起的输入框听写与「和普拉娜通话」使用以下第三方内容，均不适用本项目的 PolyForm Noncommercial 许可证：

- [Vosk](https://github.com/alphacep/vosk-api) Android 库 `org.vosk:vosk-android` 0.3.75（Apache License 2.0），`libvosk.so` 来自其 AAR；
- [JNA](https://github.com/java-native-access/jna) 5.13.0（LGPL-2.1-or-later 或 Apache License 2.0），`libjnidispatch.so` 与 `jna-classes.jar` 来自其 AAR；
- Vosk 中文小模型 `vosk-model-small-cn-0.22`（Apache License 2.0，来源 <https://alphacephei.com/vosk/models>）。

这些二进制与模型不在本仓库中提交，仅随构建产物分发；使用与再分发须遵守各自上游许可及模型说明。

## 角色形象与 Live2D 运行时

Android 客户端 0.4.6 起可在「角色与悬浮」中切换角色形象。随 APK 内置的 Shimo Live2D 模型（`android/web/models/shimo/`）来自用户提供的 `Plana-Q-Shimo-05.zip`；Live2D Cubism 播放器代码（`android/source/shared/live2d.js`）改编自 Plana Alive Next 预览版包内的 `@doki-land/live2d` 运行时。模型与运行时代码的版权及许可归各自权利人所有，不适用本项目的 PolyForm Noncommercial 许可证。

## 软件依赖与构建工具

Node.js、Rust、JDK 与 Android SDK 构建工具（aapt2、d8、apksigner 等）中的其他直接、间接依赖，分别遵循其上游许可证。具体依赖与版本请查看对应的 `Cargo.toml`、构建脚本与已安装依赖内的许可文件。

分发构建产物时，仍需按各依赖要求保留或附带相关声明。本项目的 `LICENSE` 和 `NOTICE` 不替代这些要求。
