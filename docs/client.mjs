// SPDX-License-Identifier: MIT
import { encodeFrame, encodeMessage, FrameStreamParser } from './protocol/frame.mjs';

const request = 0x4b80;
const response = 0x4b81;
const options = {wireMode: 'xor', responseChecksum: 'placeholder'};
const errors = ['成功', '应用格式或校验不符', '请在手台的应用列表按 F 进入安装页',
  '目标槽位有其他数据', '目标槽内容已变动，请刷新', 'NOR 写入或读回失败', '需要 4 MiB NOR'];
const view = data => new DataView(data.buffer, data.byteOffset, data.byteLength);

export function appHash(data) {
  let hash = 0x811c9dc5;
  for (const byte of data) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

function readHeader(data) {
  if (!(data instanceof Uint8Array) || data.length < 32)
    throw new Error('请选择本上位机支持的 .k10app 文件');
  const dv = view(data);
  const code = dv.getUint16(6, true);
  const entry = dv.getUint16(8, true);
  const fixups = dv.getUint16(10, true);
  const name = data.subarray(16, 32);
  const end = name.indexOf(0);
  const length = 32 + code + 2 * fixups;
  if (dv.getUint32(0, true) !== 0x4130314b || dv.getUint16(4, true) !== 1 || length > 352 ||
      code % 2 || code < 2 || !(entry & 1) || entry >= code ||
      end < 1 || name[15] || name.subarray(0, end).some(byte => byte < 32 || byte > 126))
    throw new Error('应用格式不符');
  return {name: new TextDecoder().decode(name.subarray(0, end)), header: data.slice(0, 32),
    code, fixups, length, checksum: dv.getUint32(12, true)};
}

export function readModule(data) {
  const info = readHeader(data);
  if (data.length !== info.length || appHash(data.subarray(32)) !== info.checksum)
    throw new Error('应用校验不符');
  const dv = view(data), {code, fixups} = info;
  let previous = -1;
  for (let index = 0; index < fixups; ++index) {
    const at = dv.getUint16(32 + code + index * 2, true);
    if (at <= previous || at % 4 || at + 4 > code || dv.getUint32(32 + at, true) >= code)
      throw new Error('应用地址表无效');
    previous = at;
  }
  return {...info, data};
}

export class AppInstaller {
  constructor(transport) {
    this.transport = transport;
    this.sequence = 0;
    this.parser = new FrameStreamParser({...options, direction: 'response'});
  }

  async command(operation, slot = 0, data = new Uint8Array()) {
    if (this.pending) throw new Error('请等待当前操作完成');
    if (!Number.isInteger(slot) || slot < 0 || slot >= 16) throw new Error('应用槽位无效');
    this.pending = true;
    this.sequence = this.sequence % 65535 + 1;
    const payload = new Uint8Array(4 + data.length);
    payload.set([operation, slot]);
    view(payload).setUint16(2, this.sequence, true);
    payload.set(data, 4);
    const run = async () => {
      await this.transport.write(encodeFrame(encodeMessage(request, payload), options));
      for (;;) {
        const received = await this.transport.read();
        if (received === null) throw new Error('串口已断开');
        for (const packet of this.parser.push(received)) {
          const reply = packet.payload;
          if (packet.command !== response || reply.length < 8 || reply[0] !== operation || reply[1] !== slot ||
              view(reply).getUint16(2, true) !== this.sequence) continue;
          if (reply[5] !== 1 || view(reply).getUint16(6, true) !== 16) throw new Error('手台应用协议版本不匹配');
          return reply;
        }
      }
    };
    let timer;
    let reply;
    try {
      reply = await Promise.race([run(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('手台未确认操作。请重新连接，再读取该槽状态。')), 4500);
      })]);
    } catch (error) {
      await this.transport.close();
      throw error;
    } finally {
      clearTimeout(timer);
      this.pending = false;
    }
    if (reply[4]) throw new Error(errors[reply[4]] ?? `操作失败 (${reply[4]})`);
    return reply.slice(8);
  }

  async read(slot) {
    const data = await this.command(0, slot);
    if (!data.length) return null;
    if (data.length !== 32) throw new Error('槽位回复长度不符');
    return readHeader(data);
  }

  async install(slot, module, previous) {
    const checked = readModule(module.data);
    const data = new Uint8Array(4 + checked.data.length);
    view(data).setUint32(0, previous?.checksum ?? 0, true);
    data.set(checked.data, 4);
    await this.command(1, slot, data);
    const result = await this.read(slot);
    if (!result || !checked.header.every((value, index) => value === result.header[index]))
      throw new Error('写入后槽位校验不符');
    return result;
  }
}
