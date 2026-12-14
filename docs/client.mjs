// SPDX-License-Identifier: MIT
import { encodeFrame, encodeMessage, FrameStreamParser } from './protocol/frame.mjs';

const request = 0x4b80;
const response = 0x4b81;
const options = {wireMode: 'xor', responseChecksum: 'placeholder'};
const errors = ['成功', '应用格式或校验不符', '应用写入暂不可用，请松开 PTT 并退出正在运行的应用',
  '目标槽位有其他数据', '目标槽内容已变动，请刷新', 'NOR 写入或读回失败', '需要 4 MiB NOR'];
const view = data => new DataView(data.buffer, data.byteOffset, data.byteLength);
const nativeTag = [0x4e, 0x4c, 0x42, 0x4a]; // NLBJ in the reserved title bytes
const chunkSize = 320;
const bankSlot = [16, 32, 48, 80, 112];
const bankFamily = index => index === undefined ? undefined : index >> 1;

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
  const title = new TextDecoder().decode(name.subarray(0, end));
  const marker = nativeTag.every((byte, i) => data[23 + i] === byte);
  const bank = marker && ((title === 'LBJ RX' && data[27] < 2) || (title === 'LBJ K1' && (data[27] === 2 || data[27] === 3)))
    ? data[27] : undefined;
  return {name: title, bank, header: data.slice(0, 32), code, entry, fixups, length, checksum: dv.getUint32(12, true)};
}

function readRecord(data) {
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

export function readModule(data) {
  if (!(data instanceof Uint8Array) || data.length < 16 || view(data).getUint32(0, true) !== 0x4e30314b)
    return readRecord(data);
  const dv = view(data);
  const sizeA = dv.getUint16(4, true), sizeB = dv.getUint16(6, true), size = dv.getUint32(8, true);
  if (!size || size > 32 * chunkSize || (size & 1) || 16 + sizeA + sizeB + size !== data.length)
    throw new Error('LBJ 应用包长度无效');
  const boots = [readRecord(data.subarray(16, 16 + sizeA)), readRecord(data.subarray(16 + sizeA, 16 + sizeA + sizeB))];
  const image = data.subarray(16 + sizeA + sizeB);
  const first = boots[0].bank;
  if ((first !== 0 && first !== 2) || boots[1].bank !== first + 1 ||
      size > (bankSlot[first + 1] - bankSlot[first]) * chunkSize || appHash(image) !== dv.getUint32(12, true))
    throw new Error('LBJ 应用包校验无效');
  return {name: boots[0].name, boots, image, data};
}

function segment(image, offset) {
  const body = image.subarray(offset, offset + chunkSize);
  const data = new Uint8Array(32 + body.length), dv = view(data);
  dv.setUint32(0, 0x4130314b, true);
  dv.setUint16(4, 1, true);
  dv.setUint16(6, body.length, true);
  dv.setUint16(8, 1, true);
  dv.setUint32(12, appHash(body), true);
  data.set(new TextEncoder().encode(`~LBJ${offset / chunkSize}`), 16);
  data.set(body, 32);
  return readRecord(data);
}

export class AppInstaller {
  constructor(transport) {
    this.transport = transport;
    this.sequence = 0;
    this.parser = new FrameStreamParser({...options, direction: 'response'});
  }

  async command(operation, slot = 0, data = new Uint8Array()) {
    if (this.pending) throw new Error('请等待当前操作完成');
    if (!Number.isInteger(slot) || slot < 0 || slot >= (this.version >= 5 ? 112 : this.version >= 2 ? 48 : 16))
      throw new Error('应用槽位无效');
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
          if (![1, 2, 3, 4, 5].includes(reply[5]) || view(reply).getUint16(6, true) !== 16)
            throw new Error('手台应用协议版本不匹配');
          this.version = reply[5];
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
    if (reply[4] === 2 && this.version < 3)
      throw new Error('请先升级到支持 USB 直接安装的新版入口固件');
    if (reply[4]) throw new Error(errors[reply[4]] ?? `操作失败 (${reply[4]})`);
    return reply.slice(8);
  }

  async read(slot) {
    const data = await this.command(0, slot);
    if (!data.length) return null;
    if (data.length !== 32) throw new Error('槽位回复长度不符');
    return readHeader(data);
  }

  async list() {
    const slots = [];
    for (let index = 0; index < 16; ++index) slots.push(await this.read(index));
    return slots;
  }

  async installAutomatic(module, slots) {
    let index = slots.findIndex(record => module.boots ? bankFamily(record?.bank) === bankFamily(module.boots[0].bank)
      : record?.name === module.name);
    const updating = index >= 0;
    if (!updating) index = slots.indexOf(null);
    if (index < 0) throw new Error('应用容量已满，请先删除一个应用');
    return {...await this.install(index, module, slots[index]), updating};
  }

  async install(slot, module, previous) {
    const checked = readModule(module.data);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 16) throw new Error('应用槽位无效');
    if (checked.boots) return this.installNative(slot, checked, previous);
    if (checked.bank !== undefined) throw new Error('请安装完整的 LBJ 应用包');
    const target = await this.read(slot);
    if ((target?.checksum ?? 0) !== (previous?.checksum ?? 0)) throw new Error(errors[4]);
    return this.writeRecord(slot, checked, target);
  }

  async installNative(slot, module, previous) {
    let target = await this.read(slot);
    if (this.version < 2) throw new Error('LBJ 需要新版原厂 8.01.49 应用入口固件');
    const first = module.boots[0].bank;
    if (first === 2 && this.version < 5) throw new Error('K1 移植版需要新版应用入口固件');
    const family = bankFamily(first);
    if ((target?.checksum ?? 0) !== (previous?.checksum ?? 0)) throw new Error(errors[4]);
    let existing = bankFamily(target?.bank) === family ? {slot, record: target} : undefined;
    for (let index = 0; index < 16; ++index) {
      if (index === slot) continue;
      const record = await this.read(index);
      if (bankFamily(record?.bank) !== family) continue;
      if (existing) throw new Error('检测到多个 LBJ 入口，无法确定当前使用的数据区');
      existing = {slot: index, record};
    }
    if (existing) {
      slot = existing.slot;
      target = existing.record;
    }
    const bank = target?.bank === first ? first + 1 : first;
    const parts = [];
    for (let offset = 0; offset < module.image.length; offset += chunkSize) {
      const part = segment(module.image, offset), index = bankSlot[bank] + offset / chunkSize;
      const old = await this.read(index);
      if (this.version < 3 && old && old.name !== part.name)
        throw new Error('请升级新版入口固件后直接覆盖 LBJ 数据区');
      parts.push({index, part, old});
    }
    for (const {index, part, old} of parts) {
      if (!old || !part.header.every((value, i) => value === old.header[i]))
        await this.writeRecord(index, part, old);
    }
    return this.writeRecord(slot, module.boots[bank - first], target);
  }

  async writeRecord(slot, checked, previous) {
    const data = new Uint8Array(4 + checked.data.length);
    view(data).setUint32(0, previous?.checksum ?? 0, true);
    data.set(checked.data, 4);
    await this.command(this.version >= 3 ? 2 : 1, slot, data);
    const result = await this.read(slot);
    if (!result || !checked.header.every((value, index) => value === result.header[index]))
      throw new Error('写入后槽位校验不符');
    return {...result, slot};
  }

  async remove(slot, previous) {
    if (!Number.isInteger(slot) || slot < 0 || slot >= 16) throw new Error('应用位置无效');
    const current = await this.read(slot);
    if (this.version < 4) throw new Error('请升级到支持删除应用的新版入口固件');
    if (!current || current.checksum !== previous.checksum) throw new Error(errors[4]);
    await this.removeRecord(slot, current);
    if (current.bank === undefined) return;
    const family = bankFamily(current.bank);
    for (let index = 0; index < 16; ++index)
      if (bankFamily((await this.read(index))?.bank) === family) return;
    for (let index = bankSlot[family * 2]; index < bankSlot[family * 2 + 2]; ++index) {
      const record = await this.read(index);
      if (record && /^~LBJ(?:[0-9]|[12][0-9]|3[01])$/.test(record.name) && record.entry === 1 && !record.fixups)
        await this.removeRecord(index, record);
    }
  }

  async removeRecord(slot, record) {
    const expected = new Uint8Array(4);
    view(expected).setUint32(0, record.checksum, true);
    await this.command(3, slot, expected);
    if (await this.read(slot)) throw new Error('删除后读回失败');
  }
}
