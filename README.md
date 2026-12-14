# UV-K10 Pro 应用上位机

[打开应用上位机](https://guanzi008.github.io/uv-k10pro-apps/)

网页通过机身 USB-C 串口安装应用。请使用支持 Web Serial 的桌面 Chrome 或 Edge。

## 使用

1. 手台需要基于原厂中文 8.01.49 的应用入口固件。请使用对应于手台的本地 CPS 包。
2. 正常开机，主屏长按 `8`。进入应用列表后按 `F`，打开 `APP INSTALL`。
3. 连接机身 USB-C。在网页连接手台，选择 `.k10app` 文件和槽位，点安装。
4. 安装后可拔掉 USB。手台按 `EXIT` 回应用列表，选中应用按 `MENU`。

网页提供频率信息、秒表和 LBJ 机内接收台架候选。新版入口固件可以通过原有 352 B 单帧协议分块安装 LBJ 应用包。已经安装过 LBJ 的手台可在原槽位更新。LBJ 在机内启动独立接收与解码，运行期间保持背光。界面与解码通过 BK4829 FIFO 模型回放，821.2375 MHz 射频前端仍待 UV-K10 Pro 实机验证。[LBJ 报文定义](https://github.com/adswill/OnAir-SDR/blob/main/docs/railway.md)

本仓库发布上位机源码和自制应用，`docs/` 是网站入口。
