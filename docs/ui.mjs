// SPDX-License-Identifier: MIT
import { AppInstaller, readModule } from './client.mjs';
import { WebSerialTransport } from './protocol/transports.mjs';

const get = id => document.getElementById(id);
const controls = Object.fromEntries(['connect', 'disconnect', 'refresh', 'install', 'status', 'slots', 'file', 'chosen']
  .map(id => [id, get(id)]));
const slots = Array(16).fill(undefined);
let installer, transport, selected = 0, module, busy = false;

function status(message, error = false) {
  controls.status.textContent = message;
  controls.status.classList.toggle('error', error);
}

function render() {
  const linked = transport?.opened === true;
  controls.connect.disabled = busy || linked;
  controls.disconnect.disabled = busy || !linked;
  controls.refresh.disabled = busy || !linked;
  controls.file.disabled = busy;
  for (const button of document.querySelectorAll('[data-demo]')) button.disabled = busy;
  controls.install.disabled = busy || !linked || !module || slots[selected] === undefined;
  const activeLbj = module?.boots ? slots.findIndex(slot => slot?.bank !== undefined) : -1;
  controls.install.textContent = activeLbj >= 0 ? `更新第 ${activeLbj + 1} 槽的 LBJ`
    : `${slots[selected] ? '替换' : '安装到'}第 ${selected + 1} 槽`;
  controls.chosen.textContent = module ? `${module.name} · ${module.data.length} B` : '还未选择应用';
  const rows = Array.from(controls.slots.children);
  if (rows.length) {
    for (const [index, row] of rows.entries()) {
      row.querySelector('input').checked = index === selected;
      row.querySelector('input').disabled = busy;
      row.querySelector('span').textContent = slots[index]?.name ?? (slots[index] === null ? '未安装应用' : '待读取');
    }
    return;
  }
  for (const index of slots.keys()) {
    const label = document.createElement('label'); label.className = 'slot';
    const radio = document.createElement('input');
    radio.type = 'radio'; radio.name = 'slot'; radio.value = index;
    radio.addEventListener('change', () => { selected = index; render(); });
    const number = document.createElement('strong'); number.textContent = String(index + 1).padStart(2, '0');
    const title = document.createElement('span');
    label.append(radio, number, title); controls.slots.append(label);
  }
  render();
}

async function run(action) {
  if (busy) return;
  busy = true; render();
  try { await action(); }
  catch (error) { status(error.message, true); }
  finally { busy = false; render(); }
}

async function refresh() {
  slots.fill(undefined);
  for (const index of slots.keys()) {
    status(`读取槽位 ${index + 1} / 16`);
    slots[index] = await installer.read(index);
    render();
  }
  status('已读取 16 个槽位');
}

controls.connect.addEventListener('click', () => run(async () => {
  if (!navigator.serial) throw new Error('请用支持 Web Serial 的桌面 Chrome 或 Edge 打开此页面。');
  status('选择手台串口');
  transport = await WebSerialTransport.request();
  installer = new AppInstaller(transport);
  try { await refresh(); }
  catch (error) { await transport.close(); throw error; }
}));
controls.disconnect.addEventListener('click', () => run(async () => {
  await transport.close(); installer = undefined; transport = undefined;
  slots.fill(undefined); status('已断开');
}));
controls.refresh.addEventListener('click', () => run(refresh));
controls.file.addEventListener('change', () => run(async () => {
  const file = controls.file.files[0];
  module = undefined;
  if (file) module = readModule(new Uint8Array(await file.arrayBuffer()));
  if (module) status('应用文件校验通过');
}));
for (const button of document.querySelectorAll('[data-demo]')) button.addEventListener('click', () => run(async () => {
  module = undefined;
  const result = await fetch(`./examples/${button.dataset.demo}`, {cache: 'no-cache'});
  if (!result.ok) throw new Error('无法加载示例应用');
  module = readModule(new Uint8Array(await result.arrayBuffer()));
  controls.file.value = '';
  status('示例应用已载入');
}));
controls.install.addEventListener('click', () => run(async () => {
  const index = selected;
  status('正在写入并复读校验');
  const installed = await installer.install(index, module, slots[index]);
  selected = installed.slot;
  slots[selected] = installed;
  status(`第 ${selected + 1} 槽安装成功，已复读核对`);
}));
render();
