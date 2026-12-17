# 第三方内容与权利说明

根目录的 [LICENSE](LICENSE) 适用于项目权利人有权许可的 PLANA ALIVE 原创代码，不重新许可第三方内容，也不授予第三方角色、商标、图像、音频或运行库的额外使用权。

本文件说明主要第三方内容的范围，不是完整的依赖许可证清单，也不是第三方授权证明。分发源码或构建产物时，应保留相应版权声明和许可文本，并遵守各项原始条款。

## 角色、图像与音频

本项目使用了与《蔚蓝档案 / Blue Archive》及普拉娜、阿罗娜相关的角色模型、纹理、图像、标识和音频。相关第三方权利归各自权利人所有，不能因本仓库采用 PolyForm Noncommercial 许可证而视为获得授权。

涉及的目录包括但不限于：

- `public/assets/`：角色骨骼、图集、纹理等。
- `desktop/ui/voices/`：角色音频。
- `desktop-next/src/assets/` 和 `desktop-next/assets/`：可能含有第三方内容或基于第三方内容制作的背景、角色和动画资源。

同一目录可能同时包含项目原创代码与第三方素材，具体以文件内容、原始来源和相应声明为准。对第三方内容进行裁剪、重绘、合成或其他加工，不意味着本项目能够授予其全部权利。

## Spine 运行库

`public/vendor/spine-webgl.js` 为第三方 Spine 运行库，不适用本项目的 PolyForm Noncommercial 许可证。使用或分发该运行库时，须核实并遵守所使用版本对应的 Spine Runtimes 许可及相关要求；不能假定本项目的非商业许可同时覆盖该运行库。

官方许可参考：<https://github.com/EsotericSoftware/spine-runtimes/blob/4.2/LICENSE>。此链接供查找上游条款使用，不代表仓库中的运行库已经核对为该版本。

## 软件依赖

Electron、Tauri、React、Vite、Lucide 及 Node.js / Rust 生态中的其他直接、间接依赖，分别遵循其上游许可证。具体依赖与版本请查看对应的 `package.json`、`package-lock.json`、`Cargo.toml`、`Cargo.lock` 和已安装依赖内的许可文件。

分发构建产物时，仍需按各依赖要求保留或附带相关声明。本项目的 `LICENSE` 和 `NOTICE` 不替代这些要求。
