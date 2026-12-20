# PLANA ALIVE Android

普拉娜陪伴应用的 Android 客户端（本仓库为 [cm-ysqf/Plana_Alive](https://github.com/cm-ysqf/Plana_Alive) 的 Android 修改版 fork，由 ZXH0718 维护，**仅包含 Android 客户端源码**，原 Windows/桌面端源码不在本仓库中）。

安卓测试版 0.4.6，支持 Android 8.0 及以上（本机离线语音与语音识别仅 arm64-v8a）。使用 Java 原生容器和系统 WebView，复用角色渲染、表情、口型及分句对话逻辑。角色模型与原声随 APK 打包，可离线互动；聊天、语音合成和反馈需要网络及可用云端服务，输入框听写与通话的语音识别在本机离线完成（Vosk 中文小模型，录音不上传）。

[Android 构建与功能说明](android/README.md) · [最新 Release](https://github.com/ZXH0718/Plana_Alive/releases) · [反馈问题](https://github.com/ZXH0718/Plana_Alive/issues)

## 她能做什么

| 日常 | 体验 |
| :--- | :--- |
| **手机上的陪伴** | 点击「聊聊」即可对话，回复按句显示字幕并同步语音；角色可缩放、拖动、悬浮显示。 |
| **有情绪的回应** | 表情、嘴型、光环随回复联动；支持长按快捷菜单、点击与拖动特效、浅色/深色主题。 |
| **可换的角色形象** | 「角色与悬浮」设置可在内置普拉娜（Spine）与 Shimo（Live2D，模型随 APK 内置）之间切换并记住选择。 |
| **自己的 AI 通道** | 文本、视觉、语音分别配置 API 地址、模型及 Key；支持内置服务器与 Chat Completions 兼容接口。 |
| **独立视觉通道** | 辅助功能截图交给视觉模型描述画面，再把摘要交给文本模型（可选，关闭时不采集）。 |
| **自己的语音通道** | 云端内置语音、OpenAI Audio Speech / GPT-SoVITS / 兼容接口，以及**本机离线语音**（GPT-SoVITS ONNX，arm64，无需联网）。 |
| **安静与唤醒** | Q 版小憩、启动画面、提醒、主动陪伴与敏感资源授权（图片/截图上电视图与文本服务前请求确认）。 |
| **手机助手** | 按需查询时间、存储等设备信息，公开网页研究（最多 4 轮），需要用户确认的原生操作。 |
| **语音输入与通话** | 输入框点麦克风听写（本机离线识别，结果进入可编辑草稿）；「通话」面板自动把停顿后的语音发给普拉娜并朗读回复，支持静音、打断、挂断、最小化与通话音量滑杆。 |
| **持续改进** | 公告、检查更新并安装签名 APK 更新、反馈与诊断日志导出。 |

## 从源码构建

需要 Node.js 22+、JDK 17 或更新版本、Android SDK Platform 35 和 Build Tools 35.0.0。

```powershell
$env:ANDROID_HOME = 'C:\Android\Sdk'
node android/scripts/build.mjs
node android/scripts/test-native.mjs
```

输出在 `android/release/PlanaAlive-Android-<版本>.apk`。首次构建会在 `deploy/private/` 生成本地签名文件，请妥善备份。角色模型、原声和共享前端模块的源文件已随仓库放在 [`android/source/`](android/source)，由 `android/scripts/prepare.mjs` 在构建前组装到 APK 资源目录，无需额外准备。

本机离线语音的模型（约 1.5GB）与原生库不随源码提交：构建前将语音包放到 `android/speech/`（或设 `PLANA_SPEECH_DIR`），将 `libc++_shared.so`、`libonnxruntime.so`、`libplana_speech_jni.so` 放到 `android/native/arm64-v8a/`（或设 `PLANA_NATIVE_DIR`）；缺失时脚本会警告并跳过，构建出的 APK 不含本机离线语音。

手机本地语音识别（0.4.6 起）同样不提交二进制：`android/libs/` 放 `vosk-classes.jar`（来自 `com.alphacephei:vosk-android:0.3.75`）与 `jna-classes.jar`（来自 `net.java.dev.jna:jna:5.13.0`），`android/native/arm64-v8a/` 放 `libvosk.so`、`libjnidispatch.so`，`android/asr-model/` 放 Vosk 中文模型（如 `vosk-model-small-cn-0.22` 的 `am/`、`conf/`、`graph/`、`ivector/` 等，可用 `PLANA_ASR_DIR` 指定）；缺失时 APK 不含本地语音识别。

检查共享协议与自定义通道（先执行 `node android/scripts/prepare.mjs` 生成资源）：

```powershell
node --test android/test/client.test.mjs
```

详细说明见 [android/README.md](android/README.md)。

## 项目结构

| 目录 | 内容 |
| :--- | :--- |
| [`android/`](android) | Android 客户端：Java 源码、WebView 页面、资源源文件、原生语音引擎与构建脚本 |
| [`android/app/`](android/app) | 原生 Java 容器（`WebView` 会话、语音/视觉/自定义 API、权限与悬浮窗等） |
| [`android/web/`](android/web) | 角色界面与移动端逻辑（`mobile.js`、`index.html`、`mobile.css` 等） |
| [`android/source/`](android/source) | 构建时复用的角色模型、音频、共享前端模块、提示词与更新公钥 |
| [`android/speech-engine/`](android/speech-engine) | 本机离线语音的 JNI 桥接源码与模型构成说明 |
| [`android/scripts/`](android/scripts) | `prepare.mjs` 资源准备、`build.mjs` 构建打包及测试脚本 |

## 许可证与使用范围

本项目权利人有权许可的原创代码采用 **[PolyForm Noncommercial License 1.0.0](LICENSE)**，属于源码可见、非商业使用许可。

- **非商业用途**：可依照许可证使用、研究、修改和分发，无需逐次申请授权。
- **保留声明**：分发全部或部分代码、修改版或程序副本时，须提供许可全文或其中指定的许可网址，并保留 [NOTICE](NOTICE) 中所有以 `Required Notice:` 开头的声明。建议随副本附带 `LICENSE` 和 `NOTICE`。
- **商业用途**：不在此许可的默认授权范围内；需要另行取得相关权利人的明确授权。
- **第三方内容**：角色模型、图片、音频、商标、运行库与软件依赖遵循各自的权利和许可，详见 [第三方内容说明](THIRD_PARTY_NOTICES.md)。

本仓库是 Android 修改版 fork，**仅用于非商业用途**。原创代码仍按原许可授权，`NOTICE` 中的 `Required Notice:` 声明原样保留。
