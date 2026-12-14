// SPDX-License-Identifier: MIT
import { decodeBits, parseDecoderText, decodeDiscriminatorWav } from './decoder.mjs';
import { buildRecordedApp } from './handheld.mjs';
import { ReceivedLines } from './serial.mjs';
import { WebSerialTransport } from '../protocol/transports.mjs';

const el = id => document.getElementById(id);
const file = el('recording'), input = el('raw'), format = el('format');
const status = el('status'), rows = el('rows'), clock = el('clock');
let running = false;
let receiver, connecting = false;
let audio;

el('tone').addEventListener('change', async () => {
  if (!el('tone').checked) return;
  try {
    audio ??= new AudioContext();
    await audio.resume();
  } catch {
    el('tone').checked = false;
  }
});

function notify() {
  if (!el('tone').checked || audio?.state !== 'running') return;
  const now = audio.currentTime;
  const oscillator = audio.createOscillator(), gain = audio.createGain();
  oscillator.frequency.value = 660;
  gain.gain.setValueAtTime(0.08, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + 0.16);
}

async function exportApp(train) {
  const template = await fetch('../examples/lbj-replay.k10app');
  if (!template.ok) throw new Error('无法读取 LBJ 回看模板。');
  const module = buildRecordedApp(new Uint8Array(await template.arrayBuffer()), train);
  const url = URL.createObjectURL(new Blob([module], {type: 'application/octet-stream'}));
  const link = document.createElement('a');
  link.href = url; link.download = 'lbj-record.k10app'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status.textContent = '已生成回看应用。在应用上位机选择下载的 .k10app 安装。';
  status.classList.remove('error');
}

function render(records, source = '回放') {
  const trains = records.filter(item => item.kind === 'train');
  const utc = records.filter(item => item.kind === 'clock').at(-1);
  rows.replaceChildren();
  for (const train of trains.slice(-100).reverse()) {
    const row = document.createElement('tr');
    const mileage = train.mileageTenths === null ? '—' : (train.mileageTenths / 10).toFixed(1);
    const values = [source === '合成示例' ? source : '列车报文', train.train, train.speedKmh ?? '—', mileage,
      train.direction === 'up' ? '上行' : '下行', train.corrected === null ? '解码文本' : `BCH，纠正 ${train.corrected} 位`];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    const action = document.createElement('td');
    const button = document.createElement('button');
    button.className = 'secondary'; button.textContent = '导出手台回看';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await exportApp(train); }
      catch (error) { status.textContent = error.message; status.classList.add('error'); }
      finally { button.disabled = false; }
    });
    action.append(button); row.append(action);
    rows.append(row);
  }
  clock.hidden = !utc;
  clock.textContent = utc ? `时间广播 ${utc.clock}` : '';
  el('export-note').hidden = !trains.length;
  status.textContent = records.length ? `${source} · ${trains.length} 条列车报文，${records.length - trains.length} 条时间报文`
    : '未解码到完整的受支持报文';
  status.classList.remove('error');
}

file.addEventListener('change', () => {
  const name = file.files[0]?.name.toLowerCase() ?? '';
  format.value = name.endsWith('.wav') ? 'wav' : name.endsWith('.bits') ? 'bits' : 'text';
});
input.addEventListener('input', () => { file.value = ''; });
el('demo').addEventListener('click', () => {
  file.value = '';
  input.value = '48202 124 08732\n48203 098 -08691';
  format.value = 'text';
  render(parseDecoderText(input.value), '合成示例');
});

function updateReceiver() {
  el('receiver').disabled = running || connecting || Boolean(receiver);
  el('stop').disabled = !receiver;
  el('baud').disabled = connecting || Boolean(receiver);
  for (const id of ['demo', 'decode', 'recording', 'format', 'raw']) {
    el(id).disabled = running || connecting || Boolean(receiver);
  }
}

el('receiver').addEventListener('click', async () => {
  if (running || connecting || receiver) return;
  connecting = true;
  updateReceiver();
  const terminal = el('receiver-state');
  const decoder = new ReceivedLines();
  let history = [];
  const recent = new Map();
  let link;
  try {
    link = await WebSerialTransport.request({baudRate: Number(el('baud').value)});
    receiver = link;
    connecting = false;
    updateReceiver();
    terminal.textContent = '串口已连接，等待接收器报文';
    while (receiver === link) {
      const chunk = await link.read();
      if (!chunk || receiver !== link) break;
      const reports = decoder.push(chunk);
      if (reports.length) {
        history = history.concat(reports).slice(-100);
        render(history, '外部串口');
        terminal.textContent = `最近一次收到报文 ${new Date().toLocaleTimeString()}`;
        const now = Date.now();
        for (const [train, seen] of recent) if (now - seen >= 30000) recent.delete(train);
        let signal = false;
        for (const report of reports) {
          if (report.kind !== 'train') continue;
          if (!recent.has(report.train)) signal = true;
          recent.set(report.train, now);
        }
        if (signal) notify();
      }
    }
    if (receiver === link) terminal.textContent = '报文串口已断开，表格保留最后结果';
  } catch (error) {
    if (!link || receiver === link) terminal.textContent = error.message;
  } finally {
    if (receiver === link) {
      receiver = undefined;
      if (link) await link.close();
    }
    if (!link) connecting = false;
    updateReceiver();
  }
});

el('stop').addEventListener('click', async () => {
  const link = receiver;
  receiver = undefined;
  el('receiver-state').textContent = '外部接收器已断开';
  if (link) await link.close();
  updateReceiver();
});
el('decode').addEventListener('click', async () => {
  if (running || connecting || receiver) return;
  running = true;
  updateReceiver();
  try {
    const selected = file.files[0];
    if (selected?.size > 12 * 1024 * 1024) throw new Error('文件超过 12 MiB，请先截取录制片段。');
    if (format.value === 'wav') {
      if (!selected) throw new Error('请选择鉴频基带 WAV 文件。');
      render(decodeDiscriminatorWav(await selected.arrayBuffer()));
    } else {
      const text = selected ? await selected.text() : input.value;
      render(format.value === 'bits' ? decodeBits(text) : parseDecoderText(text));
    }
  } catch (error) {
    render([]);
    status.textContent = error.message;
    status.classList.add('error');
  } finally {
    running = false;
    updateReceiver();
  }
});
