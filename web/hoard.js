// The Magpie Trinket Hoard: odds and ends to add to her nest, drawn here. Now and then she throws one out again.
// A trinket in the nest is a find with `hoard` set to its id. That mark is the only thing that lets her throw
// something out by herself, so a find without it is never touched: storage.js drops it from anything that comes
// out of a backup, and app.js drops it when a trinket is cut again.
(function (global) {
  'use strict';

  const SIZE = 480;
  const TAU = Math.PI * 2;
  const THROW_AFTER = 60 * 1000;   // a new trinket is safe for this long

  const BRASS = [[0, '#FFF5B8'], [0.28, '#E6B438'], [0.55, '#9A6C1B'], [0.8, '#F6D365'], [1, '#785012']];
  const GOLD = [[0, '#FFF8C4'], [0.35, '#F4C430'], [0.68, '#A97114'], [1, '#FFE680']];
  const CHROME = [[0, '#FFFFFF'], [0.3, '#A7B4C4'], [0.55, '#4A5568'], [0.8, '#EDF2F7'], [1, '#718096']];

  // Everything is drawn round the middle of the picture
  function pens(ctx) {
    const fade = (g, stops) => { for (const [at, color] of stops) g.addColorStop(at, color); return g; };
    return {
      line: (x0, y0, x1, y1, stops) => fade(ctx.createLinearGradient(x0, y0, x1, y1), stops),
      ball: (x, y, r0, r1, stops) => fade(ctx.createRadialGradient(x, y, r0, 0, 0, r1), stops),
      disc(x, y, r, fill) { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); },
      ring(x, y, r, width, stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.stroke(); },
      stroke(points, width, stroke) {
        ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath(); points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      },
      star(spikes, outer, inner, fill, turn = -Math.PI / 2) {
        ctx.fillStyle = fill; ctx.beginPath();
        for (let i = 0; i < spikes * 2; i++) {
          const a = (i * Math.PI) / spikes + turn, r = i % 2 ? inner : outer;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath(); ctx.fill();
      }
    };
  }

  const TRINKETS = [
    { id: 'brass-key', name: 'Brass Key', draw(ctx, p) {
      ctx.rotate(-0.42);
      const brass = p.line(-150, -40, 150, 40, BRASS);
      p.ring(-105, 0, 48, 22, brass);
      p.ring(-105, -24, 14, 10, brass);
      p.ring(-105, 24, 14, 10, brass);
      p.stroke([[-54, 0], [132, 0]], 20, brass);
      p.stroke([[-36, -18], [-36, 18]], 8, brass);
      p.stroke([[-24, -15], [-24, 15]], 8, brass);
      ctx.fillStyle = brass;
      ctx.fillRect(72, 6, 18, 48); ctx.fillRect(102, 6, 16, 36); ctx.fillRect(88, 28, 16, 12);
      p.disc(-125, -22, 6, '#FFFFFF');
    } },
    { id: 'pocket-watch', name: 'Pocket Watch', draw(ctx, p) {
      ctx.translate(0, 16);
      p.ring(0, -142, 22, 10, '#DCE4EE');
      ctx.fillStyle = '#B8C4D4'; ctx.fillRect(-14, -124, 28, 20);
      p.disc(0, 0, 112, p.line(-110, -110, 110, 110, CHROME));
      p.disc(0, 0, 92, '#F7F3E9');
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6;
        p.stroke([[Math.cos(a) * 74, Math.sin(a) * 74], [Math.cos(a) * 85, Math.sin(a) * 85]], i % 3 ? 2 : 4, '#1E293B');
      }
      p.stroke([[0, 0], [-34, -46]], 5, '#1E293B');
      p.stroke([[0, 0], [54, -20]], 3.5, '#1E293B');
      p.disc(0, 0, 6, '#D98A1E');
    } },
    { id: 'black-button', name: 'Black Button', draw(ctx, p) {
      p.disc(0, 0, 112, p.ball(-32, -37, 16, 116, [[0, '#4A4E57'], [0.55, '#202329'], [1, '#0C0D10']]));
      p.ring(0, 0, 90, 5, '#484D57');
      for (const [x, y] of [[-24, -24], [24, -24], [-24, 24], [24, 24]]) p.disc(x, y, 11, '#050607');
      p.stroke([[-24, -24], [24, 24]], 6, '#6B717D');
      p.stroke([[24, -24], [-24, 24]], 6, '#6B717D');
    } },
    { id: 'gold-coin', name: 'Gold Coin', draw(ctx, p) {
      p.disc(0, 0, 108, p.line(-108, -108, 108, 108, GOLD));
      p.ring(0, 0, 88, 5, '#FFF9D6');
      p.star(5, 56, 24, '#B67D16');
      p.disc(-40, -52, 8, '#FFFFFF');
    } },
    { id: 'sea-glass', name: 'Sea Glass', draw(ctx, p) {
      ctx.rotate(0.25);
      ctx.fillStyle = p.ball(-30, -35, 10, 125, [[0, '#B8FFF5'], [0.35, '#2CC5B8'], [0.75, '#196E78'], [1, '#0F3F52']]);
      ctx.beginPath();
      ctx.moveTo(-88, -32);
      ctx.bezierCurveTo(-96, -98, 22, -118, 86, -54);
      ctx.bezierCurveTo(124, -14, 98, 92, 24, 104);
      ctx.bezierCurveTo(-56, 116, -82, 44, -88, -32);
      ctx.fill();
      ctx.fillStyle = p.line(-40, -60, 70, 50, [[0, 'rgba(167, 139, 250, 0.55)'], [0.5, 'rgba(56, 189, 248, 0.25)'], [1, 'rgba(255, 255, 255, 0.65)']]);
      ctx.beginPath(); ctx.ellipse(-18, -26, 46, 22, -0.4, 0, TAU); ctx.fill();
    } },
    { id: 'wax-seal', name: 'Wax Seal', draw(ctx, p) {
      ctx.fillStyle = p.ball(-25, -25, 12, 118, [[0, '#F05A5B'], [0.55, '#B31D2E'], [1, '#6E0F1B']]);
      ctx.beginPath();
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * TAU, r = 104 + Math.sin(a * 5) * 8 + Math.cos(a * 3) * 5;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      ctx.fill();
      p.ring(0, 0, 76, 6, '#7A1120');
      p.star(4, 46, 16, '#E6464D', 0);
    } },
    { id: 'foil-star', name: 'Foil Star', draw(ctx, p) {
      p.star(5, 124, 54, p.line(-110, -110, 110, 110, [[0, '#FFF8CC'], [0.35, '#F4C430'], [0.65, '#C48418'], [1, '#FFE78A']]));
    } },
    { id: 'marble', name: 'Glass Marble', draw(ctx, p) {
      p.disc(0, 0, 104, p.ball(-34, -38, 8, 108, [[0, '#EAF6FF'], [0.35, '#7CC4F0'], [0.8, '#2464A8'], [1, '#123A6B']]));
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, 98, 0, TAU); ctx.clip();
      for (const [dy, color] of [[-16, '#F4C430'], [6, '#F5EFE2'], [26, '#E0532F']]) {
        ctx.strokeStyle = color; ctx.lineWidth = 15; ctx.globalAlpha = 0.85;
        ctx.beginPath(); ctx.moveTo(-86, dy + 34); ctx.bezierCurveTo(-30, dy - 56, 30, dy + 56, 86, dy - 34); ctx.stroke();
      }
      ctx.restore();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath(); ctx.ellipse(-40, -50, 24, 13, -0.7, 0, TAU); ctx.fill();
    } },
    { id: 'bottle-cap', name: 'Bottle Cap', draw(ctx, p) {
      p.star(21, 112, 99, p.line(-110, -110, 110, 110, CHROME));
      p.disc(0, 0, 88, p.ball(-26, -30, 10, 92, [[0, '#FF8A70'], [0.5, '#D4312B'], [1, '#8E1620']]));
      p.ring(0, 0, 70, 4, '#F5EFE2');
      p.star(6, 44, 22, '#F5EFE2');
    } },
    { id: 'silver-ring', name: 'Silver Ring', draw(ctx, p) {
      ctx.translate(0, 22);
      p.ring(0, 0, 80, 21, p.line(-90, -90, 90, 90, CHROME));
      p.ring(0, 0, 90, 2, 'rgba(255, 255, 255, 0.7)');
      ctx.translate(0, -100);
      p.disc(0, 0, 36, '#A7B4C4');
      p.star(4, 31, 24, p.line(-26, -26, 26, 26, [[0, '#F5D0FE'], [0.4, '#A855F7'], [1, '#4C1D95']]));
      p.disc(-9, -10, 5, '#FFFFFF');
    } },
    { id: 'paper-clip', name: 'Paper Clip', draw(ctx, p) {
      ctx.rotate(0.5);
      const steel = p.line(-50, -130, 50, 130, [[0, '#DCE4EE'], [0.3, '#8492A6'], [0.55, '#F8FAFC'], [0.8, '#74839A'], [1, '#E2E8F0']]);
      ctx.strokeStyle = steel; ctx.lineWidth = 14; ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-26, -58); ctx.lineTo(-26, 58);
      ctx.arc(0, 58, 26, Math.PI, 0, true);
      ctx.lineTo(26, -84);
      ctx.arc(-13, -84, 39, 0, Math.PI, true);
      ctx.lineTo(-52, 78);
      ctx.arc(0, 78, 52, Math.PI, 0, true);
      ctx.lineTo(52, -46);
      ctx.stroke();
    } },
    { id: 'jingle-bell', name: 'Jingle Bell', draw(ctx, p) {
      const brass = p.line(-100, -100, 100, 100, BRASS);
      p.ring(0, -112, 18, 10, brass);
      p.disc(0, 6, 102, p.ball(-34, -34, 8, 112, [[0, '#FFF9D6'], [0.35, '#F4C430'], [0.8, '#A97114'], [1, '#6B470C']]));
      p.stroke([[-100, 6], [100, 6]], 9, '#8A5C12');
      p.stroke([[0, 40], [0, 84]], 11, '#3A2606');
      p.disc(0, 40, 14, '#3A2606');
      ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.beginPath(); ctx.ellipse(-40, -48, 20, 10, -0.7, 0, TAU); ctx.fill();
    } }
  ];

  const named = (id) => TRINKETS.find((t) => t.id === id) || null;

  function draw(trinket, backdrop) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (backdrop) { ctx.fillStyle = backdrop; ctx.fillRect(0, 0, SIZE, SIZE); }
    ctx.translate(SIZE / 2, SIZE / 2);
    trinket.draw(ctx, pens(ctx));
    return canvas;
  }

  // A trinket as a cut-out, ready for the nest
  function make(id) {
    const trinket = named(id);
    const image = draw(trinket).getContext('2d').getImageData(0, 0, SIZE, SIZE);
    const mask = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < mask.length; i++) if (image.data[i * 4 + 3] >= 128) mask[i] = 255;
    return {
      kind: 'object', title: trinket.name, hoard: id,
      palette: global.MagpieColor.extractPaletteFromImageData(image, mask, 5),
      stickerDataUrl: global.MagpieCutter.renderStickerDataUrl(image, mask, 'object'),
      originalDataUrl: draw(trinket, '#6F675C').toDataURL('image/jpeg', 0.72)
    };
  }

  // Whether she may throw this out by herself. Marked Mine or written on, a trinket is no longer hers to throw.
  function mayThrow(find) {
    return Boolean(find && typeof find.hoard === 'string' && named(find.hoard)) && find.level !== 'mine' && !find.note;
  }

  function throwable(finds, now = Date.now()) {
    return finds.filter((f) => mayThrow(f) && now - f.createdAt > THROW_AFTER);
  }

  global.MagpieHoard = { TRINKETS, named, draw, make, mayThrow, throwable };
})(typeof window !== 'undefined' ? window : globalThis);
