// SPDX-License-Identifier: MIT
// Receive-side POCSAG framing, ITU-R M.584-2. The LBJ fields are kept separate
// from the BCH-checked POCSAG layer and are never used to infer track clearance.
const SYNC = 0x7cd215d8;
const IDLE = 0x7a89c197;
const NUMERIC = '0123456789*U -][';
const BASIC = 1234000;
const CLOCK = 1234008;
const MAX_BITS = 2_000_000;

function syndrome(word) {
  let parity = word >>> 0;
  parity ^= parity >>> 16;
  parity ^= parity >>> 8;
  parity ^= parity >>> 4;
  parity ^= parity >>> 2;
  parity ^= parity >>> 1;
  let remainder = word >>> 1;
  for (let bit = 30; bit >= 10; bit--) {
    if ((remainder >>> bit) & 1) remainder ^= 0x769 << (bit - 10);
  }
  return (remainder << 1) | (parity & 1);
}

const correction = new Map(Array.from({length: 32}, (_unused, bit) => {
  const mask = (1 << bit) >>> 0;
  return [syndrome(mask), mask];
}));

export function checkWord(word) {
  const error = syndrome(word);
  if (!error) return {word: word >>> 0, corrected: 0};
  const mask = correction.get(error);
  if (mask === undefined) return null;
  return {word: (word ^ mask) >>> 0, corrected: 1};
}

function numericWord(word) {
  let result = '';
  for (let shift = 27; shift >= 11; shift -= 4) {
    const value = (word >>> shift) & 15;
    const reverse = ((value & 1) << 3) | ((value & 2) << 1) | ((value & 4) >>> 1) | ((value & 8) >>> 3);
    result += NUMERIC[reverse];
  }
  return result;
}

export function parseNumeric(address, input) {
  if (address === CLOCK) {
    const clock = input.slice(1, 5);
    if (!/^[0-9]{4}$/.test(clock) || +clock.slice(0, 2) > 23 || +clock.slice(2) > 59) return null;
    return {kind: 'clock', clock: `${clock.slice(0, 2)}:${clock.slice(2)}`};
  }
  if (address !== BASIC || input.length !== 15 || input[5] !== ' ' || ![' ', '-'].includes(input[9])) return null;
  const train = input.slice(0, 5).trim();
  const speed = input.slice(6, 9).trim();
  const mileage = input.slice(10, 15).trim();
  if (!/^\d{1,5}$/.test(train) || +train === 0 || !/^\d{0,3}$/.test(speed) || !/^\d{0,5}$/.test(mileage)) return null;
  return {kind: 'train', train, speedKmh: speed ? Number(speed) : null,
    mileageTenths: mileage ? Number(mileage) * (input[9] === '-' ? -1 : 1) : null,
    direction: Number(train.at(-1)) % 2 ? 'down' : 'up'};
}

export function decodeBits(bits) {
  if (bits.length > MAX_BITS || /[^01\s]/.test(bits)) throw new Error('码流文件应只包含 0、1 和空白，最多 200 万字符。');
  const data = bits.replace(/\s/g, '');
  const frames = [];
  let word = 0, synchronized = false, polarity = 0, position = 0, wordBits = 0, page;
  const finishPage = () => {
    if (page && !page.damaged) {
      const decoded = parseNumeric(page.address, page.digits);
      if (decoded) frames.push({...decoded, address: page.address, corrected: page.corrected, source: 'pocsag'});
    }
    page = undefined;
  };
  for (const bit of data) {
    word = ((word << 1) | (bit === '1' ? 1 : 0)) >>> 0;
    if (!synchronized) {
      if (word === SYNC || word === (~SYNC >>> 0)) {
        polarity = word === SYNC ? 0 : 0xffffffff;
        synchronized = true;
        position = wordBits = 0;
      }
      continue;
    }
    if (++wordBits !== 32) continue;
    wordBits = 0;
    const received = (word ^ polarity) >>> 0;
    if (position === 16) {
      if (received !== SYNC) {
        page = undefined;
        synchronized = false;
      }
      position = 0;
      continue;
    }
    const slot = position++;
    const result = checkWord(received);
    if (!result) {
      if (page) page.damaged = true;
      continue;
    }
    if (result.word === IDLE) {
      finishPage();
    } else if ((result.word >>> 31) === 0) {
      finishPage();
      const address = ((result.word >>> 13) << 3) | (slot >>> 1);
      if (address === BASIC || address === CLOCK) page = {address, digits: '', corrected: result.corrected};
    } else if (page && !page.damaged) {
      if (page.digits.length >= 15) page.damaged = true;
      else {
        page.digits += numericWord(result.word);
        page.corrected += result.corrected;
      }
    }
  }
  return frames;
}

export function parseDecoderText(text) {
  if (text.length > MAX_BITS) throw new Error('报文文本过长。');
  const frames = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/Address:\s*(\d+)\s+Function:\s*\d+\s+Numeric: (.{5,15})\s*$/i);
    const direct = line.length === 15 ? parseNumeric(BASIC, line) : null;
    const result = match ? parseNumeric(Number(match[1]), match[2]) : direct;
    if (result) frames.push({...result, source: 'text', corrected: null});
  }
  return frames;
}

function pcm16(buffer) {
  const data = new DataView(buffer);
  if (data.byteLength < 44 || data.getUint32(0) !== 0x52494646 || data.getUint32(8) !== 0x57415645)
    throw new Error('请选择 RIFF/WAV 文件。');
  let sampleRate, samples;
  for (let offset = 12; offset + 8 <= data.byteLength;) {
    const kind = data.getUint32(offset), length = data.getUint32(offset + 4, true);
    const from = offset + 8;
    if (from + length > data.byteLength) throw new Error('WAV 数据不完整。');
    if (kind === 0x666d7420 && length >= 16) {
      if (data.getUint16(from, true) !== 1 || data.getUint16(from + 2, true) !== 1 ||
          data.getUint16(from + 14, true) !== 16) throw new Error('请导入单声道 16 位 PCM 鉴频基带 WAV。');
      sampleRate = data.getUint32(from + 4, true);
    } else if (kind === 0x64617461) {
      if (length & 1) throw new Error('PCM 样点长度无效。');
      samples = new DataView(buffer, from, length);
    }
    offset = from + length + (length & 1);
  }
  if (!samples || !sampleRate || sampleRate < 8000 || sampleRate > 96000 || samples.byteLength / 2 > sampleRate * 60)
    throw new Error('需要 8–96 kHz、最长 60 秒的鉴频基带 WAV。');
  return {samples, sampleRate};
}

export function decodeDiscriminatorWav(buffer) {
  const {samples, sampleRate} = pcm16(buffer);
  const count = samples.byteLength / 2;
  if (count < sampleRate / 10) return [];
  // Remove slow DC offset. Test symbol sampling phases and retain the phase
  // with the most complete BCH-checked pages and the fewest corrections.
  const integral = new Float64Array(count + 1);
  let average = samples.getInt16(0, true);
  for (let i = 0; i < count; i++) {
    const sample = samples.getInt16(2 * i, true);
    average += (sample - average) / (sampleRate / 18);
    integral[i + 1] = integral[i] + sample - average;
  }
  const period = sampleRate / 1200;
  let best = [];
  for (let phase = 0; phase < 8; phase++) {
    const digits = [];
    for (let center = period * (0.4 + phase / 8); center + period * 0.27 < count; center += period) {
      const a = Math.round(center - period * 0.27), b = Math.round(center + period * 0.27);
      digits.push(integral[b] > integral[a] ? '1' : '0');
    }
    const frames = decodeBits(digits.join(''));
    const errors = list => list.reduce((sum, item) => sum + item.corrected, 0);
    if (frames.length > best.length || (frames.length === best.length && errors(frames) < errors(best))) best = frames;
  }
  return best.map(frame => ({...frame, source: 'wav'}));
}
