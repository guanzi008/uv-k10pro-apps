// SPDX-License-Identifier: MIT
import { appHash, readModule } from '../client.mjs';

const marker = new TextEncoder().encode('K10LBJ01');
const rowBytes = 18;

export function buildRecordedApp(template, train) {
  const info = readModule(template);
  if (info.name !== 'LBJ Replay' || train.kind !== 'train' || !/^\d{1,5}$/.test(train.train))
    throw new Error('需要列车报文和 LBJ 回看模块。');
  const data = template.slice();
  const end = 32 + info.code;
  let location = -1;
  for (let offset = 32; offset + marker.length + 3 * rowBytes <= end; offset++) {
    if (!marker.every((value, index) => data[offset + index] === value)) continue;
    if (location !== -1) throw new Error('回看模块布局有重复记录区。');
    location = offset + marker.length;
  }
  if (location === -1) throw new Error('回看模块布局不匹配。');
  const speed = train.speedKmh === null ? '--' : `${train.speedKmh} km/h`;
  const mileage = train.mileageTenths === null ? '--' : (train.mileageTenths / 10).toFixed(1);
  const lines = [`Train ${train.train} ${train.direction === 'up' ? 'UP' : 'DN'}`, `Speed ${speed}`, `KM ${mileage}`];
  const encode = new TextEncoder();
  for (const [index, line] of lines.entries()) {
    const bytes = encode.encode(line);
    const offset = location + index * rowBytes;
    if (bytes.length >= rowBytes) throw new Error('报文字段过长。');
    data.fill(0, offset, offset + rowBytes);
    data.set(bytes, offset);
  }
  new DataView(data.buffer).setUint32(12, appHash(data.subarray(32)), true);
  return readModule(data).data;
}
