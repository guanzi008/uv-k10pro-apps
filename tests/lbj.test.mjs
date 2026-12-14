// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import { checkWord, decodeBits, decodeDiscriminatorWav, parseDecoderText } from '../docs/lbj/decoder.mjs';
import { buildRecordedApp } from '../docs/lbj/handheld.mjs';
import { ReceivedLines } from '../docs/lbj/serial.mjs';
import { readModule } from '../docs/client.mjs';

const SYNC = 0x7cd215d8, IDLE = 0x7a89c197;
const alphabet = '0123456789*U -][';

function fixtureWord(data) {
  const code = data << 10;
  let remainder = code;
  for (let bit = 30; bit >= 10; bit--) if ((remainder >>> bit) & 1) remainder ^= 0x769 << (bit - 10);
  const word = ((code | remainder) << 1) >>> 0;
  let parity = 0;
  for (let bit = 1; bit < 32; bit++) parity ^= (word >>> bit) & 1;
  return (word | parity) >>> 0;
}

function fixturePage(text = '48202 124 08732', flip = 0) {
  const address = 1234000;
  const words = Array(16).fill(IDLE);
  const slot = (address & 7) * 2;
  words[slot] = fixtureWord((address >>> 3) << 2);
  for (let i = 0; i < text.length; i += 5) {
    let encoded = 1;
    for (const char of text.slice(i, i + 5)) {
      const symbol = alphabet.indexOf(char);
      for (let bit = 0; bit < 4; bit++) encoded = (encoded << 1) | ((symbol >>> bit) & 1);
    }
    words[slot + 1 + i / 5] = fixtureWord(encoded);
  }
  words[slot + 1] ^= flip;
  return '10'.repeat(288) + [SYNC, ...words].map(word => (word >>> 0).toString(2).padStart(32, '0')).join('');
}

function fixtureWav(bits, rate = 16000) {
  const samples = Math.ceil(bits.length * rate / 1200) + 41;
  const b = Buffer.alloc(44 + 2 * samples);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4);
  b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const bit = bits[Math.floor((i - 21) * 1200 / rate)];
    const signal = bit === undefined ? 0 : bit === '1' ? -7000 : 7000;
    b.writeInt16LE(signal + 1100, 44 + i * 2);
  }
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
}

test('numeric LBJ reports keep the sign and display undecoded fields as absent', () => {
  const [a, b, c] = parseDecoderText('48202 124 08732\nPOCSAG1200: Address: 1234000 Function: 0 Numeric: 48203    -08691\n48203 098-08691');
  assert.equal(a.train, '48202'); assert.equal(a.direction, 'up');
  assert.equal(a.mileageTenths, 8732); assert.equal(a.speedKmh, 124);
  assert.equal(b.mileageTenths, -8691); assert.equal(b.speedKmh, null);
  assert.equal(c.mileageTenths, -8691); assert.equal(c.speedKmh, 98); assert.equal(c.direction, 'down');
  assert.deepEqual(parseDecoderText('POCSAG1200: Address: 1234008 Function: 0 Numeric: 01245'), [
    {kind: 'clock', clock: '12:45', source: 'text', corrected: null},
  ]);
  assert.deepEqual(parseDecoderText('POCSAG1200: Address: 42 Function: 0 Numeric: 48202 124 08732'), []);
});

test('POCSAG replay detects inverted polarity, corrects one error and rejects damaged pages', () => {
  const [clean] = decodeBits(fixturePage());
  assert.equal(clean.train, '48202');
  assert.equal(clean.corrected, 0);
  const inverted = fixturePage().replace(/[01]/g, bit => bit === '0' ? '1' : '0');
  assert.deepEqual(decodeBits(inverted), [clean]);
  assert.equal(decodeBits(fixturePage(undefined, 1 << 21))[0].corrected, 1);
  assert.deepEqual(decodeBits(fixturePage(undefined, 3 << 21)), []);
  assert.deepEqual(decodeBits(fixturePage().slice(0, 576 + 32 + 4 * 32)), []);
  assert.deepEqual(checkWord(IDLE), {word: IDLE, corrected: 0});
});

test('discriminator PCM replay recovers the numeric page without RF or serial I/O', () => {
  const [result] = decodeDiscriminatorWav(fixtureWav(fixturePage()));
  assert.equal(result.train, '48202');
  assert.equal(result.mileageTenths, 8732);
  assert.equal(result.source, 'wav');
  assert.throws(() => decodeDiscriminatorWav(new ArrayBuffer(48)), /RIFF/);
});

test('external receiver records survive chunk boundaries and discard oversize lines', () => {
  const receiver = new ReceivedLines(), encoder = new TextEncoder();
  assert.deepEqual(receiver.push(encoder.encode('POCSAG1200: Address: 1234')), []);
  const records = receiver.push(encoder.encode('000 Function: 0 Numeric: 48202 124 08732\r\n'));
  assert.equal(records[0].train, '48202');
  assert.deepEqual(receiver.push(encoder.encode('x'.repeat(600) + '48202 124 08732\n')), []);
});

test('on-radio export replaces only the recording rows and checksum', async () => {
  const template = new Uint8Array(await readFile(new URL('../docs/examples/lbj-replay.k10app', import.meta.url)));
  const [report] = parseDecoderText('48202 124 08732');
  const module = buildRecordedApp(template, report);
  assert.equal(module.length, 214);
  assert.equal(readModule(module).name, 'LBJ Replay');
  const output = new TextDecoder().decode(module);
  const markerAt = Buffer.from(module).indexOf('K10LBJ01');
  assert.ok(markerAt >= 32);
  assert.deepEqual(module.slice(16, markerAt + 8), template.slice(16, markerAt + 8));
  assert.deepEqual(module.slice(markerAt + 8 + 54), template.slice(markerAt + 8 + 54));
  assert.match(output, /Train 48202 UP/);
  assert.match(output, /Speed 124 km\/h/);
  assert.match(output, /KM 873\.2/);
});
