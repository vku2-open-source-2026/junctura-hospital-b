// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// QR Model 2, version 3-L. The two demo identifiers fit one byte-mode block.
const size = 29;
const dataWords = 55;
const parityWords = 15;

function multiply(a: number, b: number) {
  let result = 0;
  for (let i = 7; i >= 0; i--) {
    result = (result << 1) ^ ((result >> 7) * 0x11d);
    result ^= ((b >> i) & 1) * a;
  }
  return result;
}

export function qrPath(payload: string) {
  const bytes = new TextEncoder().encode(payload);
  if (bytes.length > 53) throw new RangeError("QR payload exceeds version 3-L capacity");
  const bits: number[] = [];
  function append(value: number, width: number) {
    for (let i = width - 1; i >= 0; i--) bits.push((value >> i) & 1);
  }
  append(4, 4);
  append(bytes.length, 8);
  bytes.forEach(byte => append(byte, 8));
  append(0, 4);

  const data = [];
  for (let i = 0; i < bits.length; i += 8)
    data.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0; data.length < dataWords; pad++) data.push(pad % 2 ? 0x11 : 0xec);

  const divisor = Array<number>(parityWords).fill(0);
  divisor[parityWords - 1] = 1;
  let root = 1;
  for (let i = 0; i < parityWords; i++) {
    for (let j = 0; j < parityWords; j++)
      divisor[j] = multiply(divisor[j], root) ^ (divisor[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  const parity = Array<number>(parityWords).fill(0);
  for (const byte of data) {
    const factor = byte ^ parity.shift()!;
    parity.push(0);
    divisor.forEach((value, index) => { parity[index] ^= multiply(value, factor); });
  }
  bits.length = 0;
  [...data, ...parity].forEach(byte => append(byte, 8));

  const grid = Array.from({ length: size }, () => Array<boolean | undefined>(size).fill(undefined));
  const set = (x: number, y: number, dark: boolean) => {
    if (x >= 0 && x < size && y >= 0 && y < size) grid[y][x] = dark;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const distance = Math.max(Math.abs(x), Math.abs(y));
      set(cx + x, cy + y, distance !== 2 && distance !== 4);
    }
  }
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++)
    set(22 + x, 22 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);

  const format = (index: number) => Boolean((0x77c4 >> index) & 1);
  for (let i = 0; i < 6; i++) set(8, i, format(i));
  set(8, 7, format(6));
  set(8, 8, format(7));
  set(7, 8, format(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, format(i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, format(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, format(i));
  set(8, size - 8, true);

  let index = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    const upward = ((right + 1) & 2) === 0;
    for (let offset = 0; offset < size; offset++) {
      const y = upward ? size - 1 - offset : offset;
      for (let x = right; x >= right - 1; x--) {
        if (grid[y][x] !== undefined) continue;
        set(x, y, Boolean(bits[index++]) !== ((x + y) % 2 === 0));
      }
    }
  }
  return grid.flatMap((row, y) => row.map((dark, x) => dark ? `M${x},${y}h1v1h-1z` : "")).join("");
}
