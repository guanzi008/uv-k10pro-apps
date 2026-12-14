// SPDX-License-Identifier: MIT
import { AppInstaller, readModule } from './client.mjs';
import { WebSerialTransport } from './protocol/transports.mjs';

const get = id => document.getElementById(id);
const appCatalog = [
  {file: 'radio-info.k10app', name: '频率信息', title: 'Radio Info'},
  {file: 'stopwatch.k10app', name: '秒表', title: 'Stopwatch'},
  {file: 'lbj-rx.k10app', name: 'LBJ 机内接收', title: 'LBJ RX'},
];
const count = 16;
let slots = [], installer, transport, busy = false;

function status(message, error = false) {
  get('status').textContent = message;
  get('status').classList.toggle('error', error);
}

function row(title, action, handler, disabled, className = '') {
  const item = document.createElement('li');
  const name = document.createElement('span');
  name.textContent = title;
  const button = document.createElement('button');
  button.textContent = action;
  button.className = className;
  button.disabled = disabled;
  button.addEventListener('click', handler);
  item.append(name, button);
  return item;
}

function render() {
  const linked = transport?.opened === true;
  const ready = linked && slots.length === count;
  const installed = slots.flatMap((record, index) => record ? [{record, index}] : []);
  const free = count - installed.length;
  get('connect').disabled = busy || linked;
  get('disconnect').disabled = busy || !linked;
  get('refresh').disabled = busy || !linked;
  get('file').disabled = busy || !ready;
  get('capacity').textContent = ready ? `${installed.length} / ${count} 已用 · 剩余 ${free}` : '';
  get('installed').replaceChildren(...installed.map(({record, index}) => row(
    appCatalog.find(app => app.title === record.name)?.name ?? record.name, '删除',
    () => run(async () => {
      status(`正在删除 ${record.name}`);
      await installer.remove(index, record);
      await refresh();
      status(`已删除 ${record.name}`);
    }), busy || !ready || installer.version < 4, 'delete')));
  if (!installed.length) {
    const empty = document.createElement('li');
    empty.className = 'empty';
    empty.textContent = ready ? '暂无已安装应用' : '连接手台后读取应用列表';
    get('installed').append(empty);
  }
  get('catalog').replaceChildren(...appCatalog.map(app => {
    const updating = installed.some(({record}) => record.name === app.title);
    return row(app.name, updating ? '更新' : '安装', () => run(async () => {
      const response = await fetch(`./examples/${app.file}`, {cache: 'no-cache'});
      if (!response.ok) throw new Error('应用下载失败');
      await install(new Uint8Array(await response.arrayBuffer()));
    }), busy || !ready || (!free && !updating));
  }));
}

async function run(action) {
  if (busy) return;
  busy = true;
  render();
  try { await action(); }
  catch (error) { status(error.message, true); }
  finally { busy = false; render(); }
}

async function refresh() {
  slots = await installer.list();
  render();
}

async function install(data) {
  const module = readModule(data);
  status(`正在写入 ${module.name}`);
  const result = await installer.installAutomatic(module, slots);
  await refresh();
  status(`${module.name} ${result.updating ? '更新' : '安装'}成功`);
}

get('connect').addEventListener('click', () => run(async () => {
  if (!navigator.serial) throw new Error('请用支持 Web Serial 的桌面 Chrome 或 Edge 打开此页面');
  status('连接手台');
  transport = await WebSerialTransport.request();
  installer = new AppInstaller(transport);
  try {
    await refresh();
    status(installer.version >= 4 ? '已连接手台' : '已连接手台。删除应用需要新版入口固件');
  } catch (error) {
    await transport.close();
    slots = [];
    throw error;
  }
}));
get('disconnect').addEventListener('click', () => run(async () => {
  await transport.close();
  installer = transport = undefined;
  slots = [];
  status('已断开');
}));
get('refresh').addEventListener('click', () => run(async () => {
  await refresh();
  status('应用列表已刷新');
}));
get('file').addEventListener('change', () => run(async () => {
  const file = get('file').files[0];
  get('file').value = '';
  if (file) await install(new Uint8Array(await file.arrayBuffer()));
}));
render();
