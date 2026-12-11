/**
 * Pawprint 團隊邀請 QR Code（黑貓點陣款）
 *
 * 輸入：邀請系統產生的完整邀請網址（和「複製邀請連結」是同一個字串）。
 * 輸出：1024×1024 白底 SVG 字串。網址一變就重新呼叫，矩陣會重建；貓與肉球造型固定。
 * 視覺依據：docs/design/pawprint-board/team-invite-qr/natural-black-paw-dots.svg（核可樣稿）。
 */
import QRCode from "qrcode";
const INK = "#101113";
const WHITE = "#FFFFFF";
// 核可樣稿用 #606060；實測 ZXing 在部分縮放尺寸會讀不到定位框，壓暗到 #404040 後全數通過。
const PAW = "#404040";
// 原版黑貓向量（brand-cat-original.svg），座標系 1024×1024
const CAT_HEAD = "M232 394 268 299Q286 265 318 299L404 388Q505 377 611 388L695 299Q731 263 747 302L787 400Q846 465 852 540C870 669 825 711 749 725Q515 758 272 725C166 709 143 642 163 527Q175 452 232 394Z";
const CAT_X = "m280 571 63 63m0-63-63 63";
const CAT_CHECK = "m658 605 27 27 61-66";
const CAT_MOUTH = "M459.8 663c-.5-10 14.5-14 16-1 1 10 7 14 14 11 7-2 10-9 12-16l7.6-24 7 27q4 16 16 14 8-1 9-12c1-12 18-10 16 2-2 17-13 26-27 26q-12 0-22-11-10 12-24 11-22-1-24.6-27Z";
const CAT_PIVOT = { x: 506, y: 511.5 };
const CAT_HEAD_WIDTH = 852 - 163;
const PAW_DEF = `<g id="paw"><g fill="${PAW}">
  <ellipse cx="-.83" cy="-.35" rx=".26" ry=".34" transform="rotate(-28 -.83 -.35)"/>
  <ellipse cx="-.29" cy="-.69" rx=".245" ry=".35" transform="rotate(-12 -.29 -.69)"/>
  <ellipse cx=".29" cy="-.69" rx=".245" ry=".35" transform="rotate(12 .29 -.69)"/>
  <ellipse cx=".83" cy="-.35" rx=".26" ry=".34" transform="rotate(28 .83 -.35)"/>
  <path d="M-.07-.18C-.39-.18-.45.04-.66.29C-.91.62-.73.93-.43.91C-.28.90-.14.82 0 .82C.14.82.28.90.43.91C.73.93.91.62.66.29C.45.04.39-.18.07-.18Z"/>
</g></g>`;
/** QR 規格的校正圖案中心座標（行列共用），第 1 版沒有。 */
function alignmentCoords(version) {
    if (version === 1)
        return [];
    const count = Math.floor(version / 7) + 2;
    const size = version * 4 + 17;
    const step = size === 145 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
    const pos = [size - 7];
    for (let i = 1; i < count - 1; i++)
        pos[i] = pos[i - 1] - step;
    pos.push(6);
    return pos.reverse();
}
/** 把只含 M/L/Q/C/Z（含隱含重複）的絕對座標路徑攤平成折線。 */
function flattenAbsolute(d, steps = 12) {
    const tokens = d.match(/[MLQCZ]|-?\d*\.?\d+/g) ?? [];
    const pts = [];
    let cmd = "M";
    let i = 0;
    let cur = { x: 0, y: 0 };
    const num = () => Number(tokens[i++]);
    while (i < tokens.length) {
        if (/[MLQCZ]/.test(tokens[i]))
            cmd = tokens[i++];
        if (cmd === "Z")
            continue;
        if (cmd === "M" || cmd === "L") {
            cur = { x: num(), y: num() };
            pts.push(cur);
            if (cmd === "M")
                cmd = "L";
        }
        else if (cmd === "Q") {
            const c1 = { x: num(), y: num() }, p = { x: num(), y: num() };
            for (let s = 1; s <= steps; s++) {
                const t = s / steps, u = 1 - t;
                pts.push({ x: u * u * cur.x + 2 * u * t * c1.x + t * t * p.x, y: u * u * cur.y + 2 * u * t * c1.y + t * t * p.y });
            }
            cur = p;
        }
        else if (cmd === "C") {
            const c1 = { x: num(), y: num() }, c2 = { x: num(), y: num() }, p = { x: num(), y: num() };
            for (let s = 1; s <= steps; s++) {
                const t = s / steps, u = 1 - t;
                pts.push({
                    x: u * u * u * cur.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p.x,
                    y: u * u * u * cur.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p.y,
                });
            }
            cur = p;
        }
    }
    return pts;
}
/** 相對座標路徑（m/l/c/q，含隱含重複）攤平；用於 ✕、✓、ω。回傳多段折線。 */
function flattenRelative(d, steps = 10) {
    const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
    const polys = [];
    let poly = [];
    let cmd = "m";
    let i = 0;
    let cur = { x: 0, y: 0 };
    let start = cur;
    const num = () => Number(tokens[i++]);
    const abs = (rel, x, y) => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    while (i < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[i]))
            cmd = tokens[i++];
        const rel = cmd === cmd.toLowerCase();
        switch (cmd.toLowerCase()) {
            case "z":
                poly.push(start);
                cur = start;
                break;
            case "m": {
                if (poly.length)
                    polys.push(poly);
                cur = abs(rel, num(), num());
                start = cur;
                poly = [cur];
                cmd = rel ? "l" : "L";
                break;
            }
            case "l":
                cur = abs(rel, num(), num());
                poly.push(cur);
                break;
            case "q": {
                const c1 = abs(rel, num(), num()), p = abs(rel, num(), num());
                for (let s = 1; s <= steps; s++) {
                    const t = s / steps, u = 1 - t;
                    poly.push({ x: u * u * cur.x + 2 * u * t * c1.x + t * t * p.x, y: u * u * cur.y + 2 * u * t * c1.y + t * t * p.y });
                }
                cur = p;
                break;
            }
            case "c": {
                const c1 = abs(rel, num(), num()), c2 = abs(rel, num(), num()), p = abs(rel, num(), num());
                for (let s = 1; s <= steps; s++) {
                    const t = s / steps, u = 1 - t;
                    poly.push({
                        x: u * u * u * cur.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p.x,
                        y: u * u * u * cur.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p.y,
                    });
                }
                cur = p;
                break;
            }
            default:
                throw new Error(`unsupported path command ${cmd}`);
        }
    }
    if (poly.length)
        polys.push(poly);
    return polys;
}
function segDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function polyDist(p, poly, closed) {
    let d = Infinity;
    for (let k = 0; k < poly.length - 1; k++)
        d = Math.min(d, segDist(p, poly[k], poly[k + 1]));
    if (closed)
        d = Math.min(d, segDist(p, poly[poly.length - 1], poly[0]));
    return d;
}
function inside(p, poly) {
    let c = false;
    for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
        const A = poly[a], B = poly[b];
        if (A.y > p.y !== B.y > p.y && p.x < ((B.x - A.x) * (p.y - A.y)) / (B.y - A.y) + A.x)
            c = !c;
    }
    return c;
}
const f = (n) => Number(n.toFixed(3)).toString();
export function renderInviteQrSvg(url, opts: { minVersion?: number; catWidthRatio?: number; sizePx?: number } = {}) {
    if (!url)
        throw new Error("invite url is empty");
    const auto = QRCode.create(url, { errorCorrectionLevel: "H" });
    const minVersion = opts.minVersion ?? 5;
    const qr = auto.version >= minVersion ? auto : QRCode.create(url, { errorCorrectionLevel: "H", version: minVersion });
    const N = qr.modules.size;
    const dark = (r, c) => qr.modules.data[r * N + c] === 1;
    const reserved = (r, c) => qr.modules.reservedBit[r * N + c] === 1;
    const QUIET = 4.5;
    // 貓頭：寬度 ≈ 矩陣寬 × catWidthRatio，中心同核可樣稿（水平略偏右 0.4/33）。
    const scale = ((opts.catWidthRatio ?? 0.585) * N) / CAT_HEAD_WIDTH;
    const center = { x: N / 2 + (0.4 * N) / 33, y: N / 2 };
    const toMod = (p) => ({ x: (p.x - CAT_PIVOT.x) * scale + center.x, y: (p.y - CAT_PIVOT.y) * scale + center.y });
    const head = flattenAbsolute(CAT_HEAD).map(toMod);
    const strokes = [
        ...flattenRelative(CAT_X).map((pl) => ({ pl: pl.map(toMod), half: 15 * scale })),
        ...flattenRelative(CAT_CHECK).map((pl) => ({ pl: pl.map(toMod), half: 16 * scale })),
    ];
    const mouth = flattenRelative(CAT_MOUTH)[0].map(toMod);
    const transform = `translate(${f(center.x)} ${f(center.y)}) scale(${f(scale)}) translate(-${CAT_PIVOT.x} -${CAT_PIVOT.y})`;
    // 功能圖案位置
    const inFinder = (r, c) => (r < 8 && c < 8) || (r < 8 && c >= N - 8) || (r >= N - 8 && c < 8);
    const alignCenters = [];
    const pos = alignmentCoords(qr.version);
    for (const r of pos)
        for (const c of pos)
            if (!inFinder(r, c))
                alignCenters.push({ x: c, y: r });
    const inAlign = (r, c) => alignCenters.some((a) => Math.abs(a.y - r) <= 2 && Math.abs(a.x - c) <= 2);
    const alignmentUnderCat = alignCenters.some((a) => [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5], [0, 0]].some(([dx, dy]) => {
        const p = { x: a.x + 0.5 + dx, y: a.y + 0.5 + dy };
        return inside(p, head) || polyDist(p, head, true) < 0.4;
    }));
    const BORDER = 0.22; // 貓頭外細白邊
    const outsideDots = [];
    const insideDots = [];
    const unitRects = [];
    for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
            if (inFinder(r, c) || inAlign(r, c))
                continue;
            if (reserved(r, c)) {
                // 時間、格式、版本、暗模組：照樣稿畫成方格，深淺都畫，蓋在貓頭上也看得清楚
                unitRects.push(`<rect x="${c}" y="${r}" width="1" height="1" fill="${dark(r, c) ? INK : WHITE}"/>`);
                continue;
            }
            const p = { x: c + 0.5, y: r + 0.5 };
            const inCat = inside(p, head);
            const dEdge = polyDist(p, head, true);
            if (!inCat) {
                if (!dark(r, c))
                    continue;
                const rr = Math.min(0.445, dEdge - BORDER - 0.06);
                if (rr >= 0.15)
                    outsideDots.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(rr)}"/>`);
            }
            else {
                if (dark(r, c))
                    continue; // 深色格由貓頭本身的墨黑代表
                let rr = Math.min(0.335, dEdge - 0.14);
                for (const s of strokes)
                    rr = Math.min(rr, polyDist(p, s.pl, false) - s.half - 0.12);
                rr = Math.min(rr, inside(p, mouth) ? 0 : polyDist(p, mouth, true) - 0.12);
                if (rr >= 0.12)
                    insideDots.push(`<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(rr)}"/>`);
            }
        }
    }
    const finders = [
        { x: 0, y: 0 },
        { x: N - 7, y: 0 },
        { x: 0, y: N - 7 },
    ]
        .map(({ x, y }) => `<rect x="${x}" y="${y}" width="7" height="7" rx="1.2" fill="${INK}"/>
    <rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="0.6" fill="${WHITE}"/>
    <rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.73" fill="${INK}"/>
    <g transform="translate(${x + 3.5} ${y + 3.5})"><use href="#paw"/></g>`)
        .join("\n    ");
    const aligns = alignCenters
        .map(({ x, y }) => `<rect x="${x - 2.3}" y="${y - 2.3}" width="5.6" height="5.6" rx="0.9" fill="${WHITE}"/>
    <rect x="${x - 2}" y="${y - 2}" width="5" height="5" rx="0.7" fill="${INK}"/>
    <rect x="${x - 1}" y="${y - 1}" width="3" height="3" rx="0.28" fill="${WHITE}"/>
    <rect x="${x}" y="${y}" width="1" height="1" rx="0.19" fill="${INK}"/>
    <g transform="translate(${x + 0.5} ${y + 0.5}) scale(.31)"><use href="#paw"/></g>`)
        .join("\n    ");
    const box = N + 2 * QUIET;
    const px = opts.sizePx ?? 1024;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="-${QUIET} -${QUIET} ${box} ${box}" role="img" aria-label="團隊邀請 QR Code">
  <defs>
    ${PAW_DEF}
  </defs>
  <rect x="-${QUIET}" y="-${QUIET}" width="${box}" height="${box}" fill="${WHITE}"/>
  <g fill="${INK}">
    ${outsideDots.join(" ")}
  </g>
  <path d="${CAT_HEAD}" transform="${transform}" fill="none" stroke="${WHITE}" stroke-width="${f((BORDER * 2) / scale)}" stroke-linejoin="round"/>
  <path d="${CAT_HEAD}" transform="${transform}" fill="${INK}"/>
  <g fill="${WHITE}">
    ${insideDots.join(" ")}
  </g>
  <g transform="${transform}">
    <g fill="none" stroke="${WHITE}" stroke-linecap="round" stroke-linejoin="round">
      <path d="${CAT_X}" stroke-width="30"/>
      <path d="${CAT_CHECK}" stroke-width="32"/>
    </g>
    <path d="${CAT_MOUTH}" fill="${WHITE}"/>
  </g>
  <g>
    ${unitRects.join("\n    ")}
  </g>
  <g>
    ${finders}
    ${aligns}
  </g>
</svg>`;
    return { svg, version: qr.version, modules: N, alignmentUnderCat };
}
