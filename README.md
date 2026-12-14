# UV-K10 Pro 应用上位机

[打开应用上位机](https://guanzi008.github.io/uv-k10pro-apps/) · [打开 LBJ 报文工具](https://guanzi008.github.io/uv-k10pro-apps/lbj/)

本工具在支持 Web Serial 的桌面 Chrome 或 Edge 上使用。选中的应用文件在浏览器本地校验后，通过机身 USB-C 串口发送给手台。

## 使用

1. 手台需要基于原厂中文 8.01.49 的应用入口固件。请使用对应于手台的本地 CPS 包。
2. 正常开机，主屏长按 `8`。进入应用列表后按 `F`，打开 `APP INSTALL`。
3. 使用数据线连接机身 USB-C。在网页连接手台，选 `.k10app` 文件和槽位，再安装。
4. 安装成功后按 `EXIT` 回到机身应用列表，选中应用按 `MENU`。

网页提供频率信息和秒表示例。现有入口固件支持 16 个槽位，每个应用文件最大 352 B。模块区为外置 NOR 上半区的 `0x240000–0x24FFFF`。

本仓库发布上位机源码和自制示例应用。`docs/` 是网站入口。串口读写、应用安装和重启读回完成了离线回放，实机结果待核对。

## LBJ 列车报文

网页可回放 821.2375 MHz LBJ 的 1200 baud POCSAG 码流、鉴频后的单声道 16 位 PCM WAV，以及解码器输出的数字报文。外部接收器串口支持 `POCSAG1200: Address: 1234000 Function: 0 Numeric: 48202 124 08732` 这一类换行分隔的文本，并可为新收到的车次播放提示音。样例中的数字为合成测试数据。码流路径核对同步字和 BCH，以实际解析到的报文显示车次、速度及公里标。

每条记录可以导出 214 B 的「LBJ Replay」`.k10app`，通过同一个上位机安装到手台回看。该应用只显示导入的记录。机身射频接收和实时解码仍待台架验证。现场以铁路正式警示和管控为准。[ITU POCSAG 格式](https://www.itu.int/rec/R-REC-M.584/en) · [公开 LBJ 字段说明](https://github.com/adswill/OnAir-SDR/blob/main/docs/railway.md) · [国家铁路局铁路安全管理条例](https://www.nra.gov.cn/xxgk/gkml/ztjg/gfzd/xzzf/202111/t20211111_261218.shtml)

运行 `node --test tests/lbj.test.mjs` 可以重放码流纠错、基带 WAV、串口分包和手台导出。
