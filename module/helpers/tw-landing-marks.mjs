/**
 * What a landing or lift-off means on the ground, drawn on the map while its window is open (only for whoever has it open): where the craft stands and which
 * way it points, its strip (what is clear and what isn't), the reach of its exhaust with the dice of every ring, and who would be caught in it.
 * The picture itself comes from tw-landed.mjs (landingPicture).
 */
const TEAL = 0x59e0d0, RED = 0xff5a4a, FLAME = 0xff9a3c, DARK = 0x11151a, rad = (deg) => (deg - 90) * Math.PI / 180;

/** { draw(picture), clear() }. Without a canvas both do nothing. */
export function landingMarks() {
  let root = null;
  const clear = () => { if (root && !root.destroyed) root.destroy({ children: true }); root = null; };
  const draw = (pic) => {
    clear();
    if (!pic || !globalThis.PIXI || !(globalThis.canvas?.interface ?? globalThis.canvas?.stage)) return;
    try { root = picture(pic); (canvas.interface ?? canvas.stage).addChild(root); }
    catch (e) { console.warn("mech-foundry | could not draw the landing", e); clear(); }
  };
  return { draw, clear };
}

function picture({ p, px, hull, heading, lane, rings, rear, units, odds }) {
  const root = new PIXI.Container(), g = root.addChild(new PIXI.Graphics()), thin = px / 28;
  root.eventMode = "none"; root.interactiveChildren = false; root.zIndex = 5500;
  const step = (deg, d, from = p) => ({ x: from.x + Math.cos(rad(deg)) * d, y: from.y + Math.sin(rad(deg)) * d });
  const label = (text, at, color, size = 0.5) => {
    const t = new PIXI.Text(text, { fontFamily: "Signika, Roboto, sans-serif", fontSize: px * size, fontWeight: "700", fill: color, stroke: DARK, strokeThickness: px * 0.09, lineJoin: "round", align: "center" });
    t.anchor.set(0.5); t.position.set(at.x, at.y); root.addChild(t);
  };
  // Her exhaust: every ring lies over those further out, so it glows more the closer to her.
  for (const r of [...rings].reverse()) {
    g.lineStyle(thin, FLAME, 0.65).beginFill(FLAME, 0.09);
    if (rear === null) g.drawCircle(p.x, p.y, r.outer);
    else g.moveTo(p.x, p.y).arc(p.x, p.y, r.outer, rad(rear - 60), rad(rear + 60)).lineTo(p.x, p.y);
    g.endFill();
  }
  // The strip, in hexes: clear ones, then what is missing.
  if (lane) {
    const w = lane.width / 2, slab = (from, to, color, alpha) => {
      if (to <= from) return;
      const a = step(lane.heading, from), b = step(lane.heading, to), s = (q, d) => step(lane.heading + 90, d, q);
      g.lineStyle(thin, color, 0.95).beginFill(color, alpha).drawPolygon([s(a, -w), s(b, -w), s(b, w), s(a, w)].flatMap(q => [q.x, q.y])).endFill();
      for (let d = from + px; d < to - 1; d += px) { const q = step(lane.heading, d), l = s(q, -w), r = s(q, w); g.lineStyle(thin * 0.7, color, 0.5).moveTo(l.x, l.y).lineTo(r.x, r.y); }
    };
    const end = (n) => (n + 0.5) * px;
    slab(0.5 * px, end(lane.clear), TEAL, 0.22); slab(end(lane.clear), end(lane.need), RED, 0.2);
    if (lane.clear < lane.need) { const c = step(lane.heading, end(lane.clear) + px / 2), k = px * 0.32; g.lineStyle(thin * 3, RED, 1).moveTo(c.x - k, c.y - k).lineTo(c.x + k, c.y + k).moveTo(c.x + k, c.y - k).lineTo(c.x - k, c.y + k); }
  }
  // Where it stands, and which way it points.
  g.lineStyle(thin * 1.6, TEAL, 1).beginFill(TEAL, 0.28).drawCircle(p.x, p.y, hull).endFill();
  const tip = step(heading, hull + px * 0.55), l = step(heading - 90, px * 0.32, step(heading, hull + px * 0.08)), r = step(heading + 90, px * 0.32, step(heading, hull + px * 0.08));
  g.lineStyle(thin, DARK, 0.9).beginFill(TEAL, 1).drawPolygon([tip.x, tip.y, l.x, l.y, r.x, r.y]).endFill();
  for (const u of units) { g.lineStyle(thin * 2, RED, 1).drawCircle(u.x, u.y, u.r); label(u.dice, { x: u.x, y: u.y - u.r - px * 0.28 }, 0xffffff, 0.44); }
  // The dice of each ring, on the side the window isn't on.
  const at = canvas.clientCoordinatesFromCanvas?.({ x: p.x, y: p.y }), out = at && at.x > globalThis.innerWidth / 2 ? 1 : -1, side = rear ?? (Math.cos(rad(heading + 90)) * out >= 0 ? heading + 90 : heading - 90);
  for (const q of rings) label(q.dice, step(side, q.outer - px / 2), 0xffd2a0, 0.36);
  if (lane) label(lane.text, step(lane.heading, (lane.need + 1.3) * px), lane.clear < lane.need ? 0xffb0a6 : 0xb8fff6);
  if (odds) root.addChild(board(p, odds, hull + px * 0.7, lane));
  return root;
}
const TONE = { good: 0x8ff0b0, fair: 0xffcf6b, bad: 0xff9a8c, no: 0xff9a8c };
/** What landing there takes, over the ship or under her: as large on the screen at any zoom. */
function board(p, { tone, lines }, off, lane) {
  const k = 1 / (canvas.stage?.scale?.x || 1), box = new PIXI.Container(), back = box.addChild(new PIXI.Graphics()), pad = 9;
  let y = pad, wide = 0;
  for (const [i, t] of lines.entries()) {
    const e = box.addChild(new PIXI.Text(t, { fontFamily: "Signika, Roboto, sans-serif", fontSize: i ? 14 : 21, fontWeight: i ? "500" : "700", fill: i ? 0xe6ebee : TONE[tone] }));
    e.resolution = 2; e.anchor.set(0.5, 0); e.y = y; y += e.height + (i ? 1 : 3); wide = Math.max(wide, e.width);
  }
  back.lineStyle(1.5, TONE[tone], 0.9).beginFill(DARK, 0.9).drawRoundedRect(-wide / 2 - pad, 0, wide + 2 * pad, y + pad - 2, 6).endFill();
  // Out of the way of the strip, and on the screen.
  const tall = (y + pad) * k, at = canvas.clientCoordinatesFromCanvas?.({ x: p.x, y: p.y - off - tall }), up = lane ? Math.cos(lane.heading * Math.PI / 180) < 0.4 : true, under = !up || (at && at.y < 60);
  box.scale.set(k); box.position.set(p.x, under ? p.y + off : p.y - off - tall);
  return box;
}
