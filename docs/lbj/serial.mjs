// SPDX-License-Identifier: MIT
import { parseDecoderText } from './decoder.mjs';

export class ReceivedLines {
  constructor() {
    this.text = '';
    this.discard = false;
    this.utf8 = new TextDecoder();
  }

  push(bytes) {
    const reports = [];
    for (const char of this.utf8.decode(bytes, {stream: true})) {
      if (char === '\n') {
        if (!this.discard) reports.push(...parseDecoderText(this.text.replace(/\r$/, '')));
        this.text = '';
        this.discard = false;
      } else if (!this.discard) {
        if (this.text.length < 512) this.text += char;
        else this.discard = true;
      }
    }
    return reports;
  }
}
