# UV-K10 Pro 应用上位机

[打开应用上位机](https://guanzi008.github.io/uv-k10pro-apps/)

网页通过机身 USB-C 串口安装应用。请使用支持 Web Serial 的桌面 Chrome 或 Edge。

## 使用

1. 手台需要基于原厂中文 8.01.49、支持 USB 直接安装的新版入口固件。请用对应的本地 CPS 包升级一次。
2. 正常开机并连接机身 USB-C。在网页连接手台，选择 `.k10app` 文件和槽位，点击安装或更新。已安装的 LBJ 会直接更新原槽位。
3. 安装后可拔掉 USB。手台主屏长按 `8` 打开应用列表，选中应用按 `MENU`。

网页提供频率信息、秒表和 LBJ 机内接收台架候选。新版入口固件支持正常开机更新应用以及覆盖应用扇区中的旧数据。LBJ 在机内接收和解码，`MENU` 切换实时、历史与原文详情。界面与解码通过 BK4829 FIFO 模型回放，821.2375 MHz 射频前端仍待 UV-K10 Pro 实机验证。[LBJRadio 界面参考](https://github.com/troilus/lbjradioweb)

本仓库发布上位机源码和自制应用，`docs/` 是网站入口。
