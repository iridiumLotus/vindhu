import { inflateSync } from "node:zlib";
/**
 * Draws the sign-in code as a looping GIF for the email: the full code, then a wave in which each
 * digit hops in turn and blushes pink. Most mail apps (Gmail, Proton, Outlook on the web) drop CSS
 * animations but play GIFs. The first frame is the full code, which is all that apps without GIF
 * animation show. Drawn at twice its shown size so it is sharp on phones.
 */
export const CODE_IMAGE = { width: 256, height: 64 };
const W = CODE_IMAGE.width * 2;
const H = CODE_IMAGE.height * 2;
// The digits 0-9 (Cascadia Mono Bold, SIL Open Font License), one 52 x 62 cell after another, two
// pixels per byte with 16 levels of coverage, deflated.
const CELL_W = 52;
const CELL_H = 62;
const DIGITS = inflateSync(Buffer.from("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", "base64"));
const ADVANCE = 66;
const GAP = 20; // between the two groups of three
const LEFT = Math.round((W - (5 * ADVANCE + CELL_W + GAP)) / 2);
const TOP = (H - CELL_H) / 2;
const digitX = (i) => LEFT + i * ADVANCE + (i >= 3 ? GAP : 0);
const FRAME_CS = 4; // 25 frames a second
const HOP_FRAMES = 14;
const STAGGER = 4;
const LIFT = 20;
const FIRST_HOLD_CS = 60;
const LAST_HOLD_CS = 240;
// 64 colours: 16 levels of coverage from the background to the digit, in 4 tints from white to pink.
// Level 0 of every tint is the background.
const BACKGROUND = [0x6e, 0x2f, 0xa6];
const REST = [0xff, 0xff, 0xff];
const BLUSH = [0xff, 0xb3, 0xdc];
const PALETTE = Buffer.from(Array.from({ length: 64 }, (_, i) => {
    const tint = (i >> 4) / 3;
    const level = (i & 15) / 15;
    return BACKGROUND.map((bg, c) => {
        const ink = REST[c] + (BLUSH[c] - REST[c]) * tint;
        return Math.round(bg + (ink - bg) * level);
    });
}).flat());
/** How far digit `i` is through its hop at `frame`: 0 at rest, 1 at the top. */
function hop(i, frame) {
    const t = (frame - i * STAGGER) / HOP_FRAMES;
    return t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t);
}
function drawDigit(canvas, digit, i, height) {
    const x0 = digitX(i);
    const y0 = TOP - Math.round(LIFT * height);
    const tint = Math.round(3 * height) << 4;
    for (let y = 0; y < CELL_H; y++) {
        for (let x = 0; x < CELL_W; x++) {
            const p = (digit * CELL_H + y) * CELL_W + x;
            const level = x & 1 ? DIGITS[p >> 1] & 15 : DIGITS[p >> 1] >> 4;
            if (level)
                canvas[(y0 + y) * W + x0 + x] = tint | level;
        }
    }
}
const MIN_CODE_SIZE = 6;
/** GIF's LZW compression of 6-bit pixels, split into its blocks of at most 255 bytes. */
function lzw(pixels) {
    const clear = 1 << MIN_CODE_SIZE;
    const end = clear + 1;
    const table = new Uint16Array(4096 << MIN_CODE_SIZE); // (prefix code, pixel) -> code, 0 = none
    const out = [];
    let bits = 0;
    let bitCount = 0;
    let size = MIN_CODE_SIZE + 1;
    let next = end + 1;
    const emit = (code) => {
        bits |= code << bitCount;
        bitCount += size;
        while (bitCount >= 8) {
            out.push(bits & 255);
            bits >>>= 8;
            bitCount -= 8;
        }
    };
    emit(clear);
    let prefix = pixels[0];
    for (let i = 1; i < pixels.length; i++) {
        const key = (prefix << MIN_CODE_SIZE) | pixels[i];
        const known = table[key];
        if (known) {
            prefix = known;
            continue;
        }
        emit(prefix);
        if (next < 4096) {
            if (next === 1 << size)
                size++;
            table[key] = next++;
        }
        else {
            emit(clear);
            table.fill(0);
            size = MIN_CODE_SIZE + 1;
            next = end + 1;
        }
        prefix = pixels[i];
    }
    emit(prefix);
    // The reader adds one more entry after that code, which can make its codes a bit longer.
    if (next === 1 << size && size < 12)
        size++;
    emit(end);
    if (bitCount > 0)
        out.push(bits & 255);
    const blocks = [Buffer.from([MIN_CODE_SIZE])];
    for (let i = 0; i < out.length; i += 255) {
        const block = out.slice(i, i + 255);
        blocks.push(Buffer.from([block.length, ...block]));
    }
    blocks.push(Buffer.from([0]));
    return Buffer.concat(blocks);
}
const u16 = (n) => [n & 255, n >> 8];
function frameBlock(canvas, x, y, w, h, delayCs) {
    const pixels = new Uint8Array(w * h);
    for (let row = 0; row < h; row++)
        pixels.set(canvas.subarray((y + row) * W + x, (y + row) * W + x + w), row * w);
    return Buffer.concat([
        // Graphic control: leave the frame in place, then the delay. Then the image's position and size.
        Buffer.from([0x21, 0xf9, 4, 0x04, ...u16(delayCs), 0, 0, 0x2c, ...u16(x), ...u16(y), ...u16(w), ...u16(h), 0]),
        lzw(pixels),
    ]);
}
export function codeGif(code) {
    if (!/^\d{6}$/.test(code))
        throw new Error("sign-in codes are six digits");
    const digits = [...code].map(Number);
    const canvas = new Uint8Array(W * H);
    digits.forEach((d, i) => drawDigit(canvas, d, i, 0));
    const parts = [
        Buffer.from("GIF89a", "latin1"),
        Buffer.from([...u16(W), ...u16(H), 0x80 | 0x50 | 5, 0, 0]), // 64-colour global palette
        PALETTE,
        Buffer.from([0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0", "latin1"), 3, 1, 0, 0, 0]), // loop forever
        frameBlock(canvas, 0, 0, W, H, FIRST_HOLD_CS),
    ];
    const y = TOP - LIFT;
    const last = 5 * STAGGER + HOP_FRAMES;
    for (let frame = 1; frame <= last; frame++) {
        // Only the digits that moved since the frame before are redrawn.
        const moved = digits.map((_, i) => i).filter((i) => hop(i, frame) !== hop(i, frame - 1));
        const x = digitX(moved[0]);
        const w = digitX(moved[moved.length - 1]) + CELL_W - x;
        for (let row = y; row < TOP + CELL_H; row++)
            canvas.fill(0, row * W + x, row * W + x + w);
        for (const i of moved)
            drawDigit(canvas, digits[i], i, hop(i, frame));
        parts.push(frameBlock(canvas, x, y, w, CELL_H + LIFT, frame === last ? LAST_HOLD_CS : FRAME_CS));
    }
    parts.push(Buffer.from([0x3b]));
    return Buffer.concat(parts);
}
//# sourceMappingURL=codeImage.js.map