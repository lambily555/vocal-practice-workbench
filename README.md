# 练唱工作台

Windows 64 位桌面练唱 App。唱歌时实时显示音名、频率、音分指针和音高曲线，并可结合人像、动作线条和声道剖面回看。录制副本保存在本机，重启后可以继续回看或删除。

## 网页版

[打开练唱工作台网页版](https://lambily555.github.io/vocal-practice-workbench/)

用 Chrome 或 Edge 打开，点击「开始录制」后允许浏览器使用麦克风和摄像头。录制保存在当前浏览器中，可以从「录制副本」回看或删除。网页版和桌面版各自保留录制。

## 下载 Windows 测试版

[在 Releases 下载最新 Windows 64 位便携包](https://github.com/lambily555/vocal-practice-workbench/releases)

完整解压到可写目录，双击「启动练唱.cmd」。第一次启动会创建桌面快捷方式。录制时可按需开启摄像头，请允许 Windows 的麦克风和摄像头权限。

## 运行源码

在 Windows 上安装 Node.js 后，在仓库目录执行：

```powershell
npm install
npm start
```

动作识别的运行文件和模型已放在 `models` 中。应用源码、图标和离线模型对应上面的测试版。声道剖面的内部结构为解剖示意，音高当前支持实时显示。

## 发布新版

触发 GitHub Actions 前，先在本机下载上一发布版的 Windows ZIP，用 `scripts/build-windows.ps1` 打包候选版，然后运行 `node scripts/check-upgrade.cjs <上一版标签> <上一版ZIP> <候选版ZIP>`。确认 Windows 和网页升级回放都通过。若修改了测试代码，使用修改后的脚本重新跑完本机预检。

本机预检通过后，将源码提交到 `main`，从 GitHub Actions 运行「发布网页版和 Windows」。仅检查时保持发布选项关闭。正式发布时填写新标签并勾选发布。

流程先用上次发布的版本生成测试录制，再用新版本验证副本列表、录制校验值和回放。两项通过后才部署网页。公开网页所有运行文件的校验值通过后，才上传已经验证的 Windows ZIP。测试使用独立数据目录。
