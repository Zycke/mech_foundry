/**
 * What a drag will cost, shown while dragging: the line runs green within
 * Walking (Cruising) MP, amber within Running (Flanking) and red past what the
 * unit has or where it can't go, and a label over the token spells out the MP.
 * Built on Foundry's own token ruler, which still shows the distance.
 */
import { costText, movePreview } from "./tw-range.mjs";
import { headingRuleOn, pathRefusal } from "./tw-heading.mjs";
import { TRACKED_TYPES } from "./tw-movement.mjs";
import { tokenFacing } from "./tw-facing.mjs";
import { tokenCenter } from "./tw-terrain.mjs";

export const MOVE_COLORS = { walk: 0x5fc46a, run: 0xf2a53a, jump: 0x5fd3e6, over: 0xff4b3e };
const VEHICLE = { walk: 'Cruise', run: 'Flank', jump: 'Jump' }, OTHER = { walk: 'Walk', run: 'Run', jump: 'Jump' };
const SHORT = { prone: 'Prone: stand up first', sideways: "Can't go sideways: turn first", level: "Can't back up over a level change" };

/** The label's lines for a path: { mode, lines }, or null for a token whose movement isn't tracked. */
export function moveLabel(doc, path) {
  const actor = doc?.actor;
  if (!TRACKED_TYPES.has(actor?.type)) return null;
  const p = movePreview(actor, path, { scene: doc.parent, facing: tokenFacing(doc._source ?? doc) });
  if (!p) return null;
  const no = headingRuleOn() ? pathRefusal(doc, path) : null, wrong = no && no.key !== 'range';
  const names = actor.type === 'ground_vehicle' ? VEHICLE : OTHER, mode = wrong ? 'over' : p.mode;
  const lines = [wrong ? SHORT[no.key] : `${p.mp} / ${p.limit} MP · ${p.mode === 'over' ? `${p.mp - p.limit} too many` : names[p.mode]}`];
  lines.push(costText(p));
  if (p.used.length) lines.push(`Used before: ${p.before} (${p.used.map(u => u.label === 'terrain' || u.label === 'standing up' ? `${u.label} ${u.mp}` : u.label).join(', ')})`);
  if (!wrong && p.over) {
    if (p.jump >= p.hexes && !p.before && p.jump > 0) lines.push(`A jump would reach (${p.jump} MP)`);
    else if (p.backs) lines.push('No running while backing up');
  }
  return { mode, lines };
}

/** The ruler, on top of whichever class is in use (a module may have put in its own). */
export function moveRuler(Base) {
  return class MechFoundryTokenRuler extends Base {
    #label = null;

    /** The planned path up to a waypoint, centre to centre from where the token stands; null for others. */
    #upTo(waypoint) {
      const doc = this.token?.document;
      if (waypoint?.stage !== 'planned' || !doc?.actor?.isOwner || !TRACKED_TYPES.has(doc.actor.type)) return null;
      const out = [];
      for (let w = waypoint; w && w.stage === 'planned'; w = w.previous) out.unshift({ x: w.center.x, y: w.center.y, free: w.action === 'displace' });
      const start = tokenCenter(doc, doc._source ?? doc), path = [start];
      for (const q of out) if (Math.hypot(q.x - path.at(-1).x, q.y - path.at(-1).y) > 1) path.push(q);
      return path.length > 1 ? path : null;
    }

    #color(waypoint, style) {
      try {
        const path = style ? this.#upTo(waypoint) : null, label = path ? moveLabel(this.token.document, path) : null;
        return label ? { ...style, color: MOVE_COLORS[label.mode] } : style;
      } catch (err) { console.warn("mech-foundry | move ruler", err); return style; }
    }

    /** @override */
    _getSegmentStyle(waypoint) { return this.#color(waypoint, super._getSegmentStyle(waypoint)); }
    /** @override */
    _getWaypointStyle(waypoint) { return this.#color(waypoint, super._getWaypointStyle(waypoint)); }

    /** @override */
    refresh(data) {
      super.refresh(data);
      try { this.#draw(data); } catch (err) { console.warn("mech-foundry | move label", err); }
    }
    /** @override */
    clear() { super.clear(); this.#hide(); }
    /** @override */
    _onVisibleChange() { super._onVisibleChange?.(); if (!this.visible) this.#hide(); }
    /** @override */
    destroy() {
      super.destroy();
      if (this.#label && !this.#label.destroyed) this.#label.destroy({ children: true });
      this.#label = null;
    }

    #hide() { if (this.#label && !this.#label.destroyed) this.#label.visible = false; }

    #draw(data) {
      const doc = this.token?.document, plans = data?.plannedMovement ?? {}, plan = plans[game.user.id] ?? Object.values(plans)[0];
      const found = [...(plan?.foundPath ?? []), ...(plan?.unreachableWaypoints ?? [])];
      if (!found.length || !doc?.actor?.isOwner) return this.#hide();
      const path = [tokenCenter(doc, doc._source ?? doc)];
      for (const w of found) { const q = { ...tokenCenter(doc, w), free: w.action === 'displace' }; if (Math.hypot(q.x - path.at(-1).x, q.y - path.at(-1).y) > 1) path.push(q); }
      const text = path.length > 1 ? moveLabel(doc, path) : null;
      if (!text) return this.#hide();
      if (!this.#label || this.#label.destroyed) {
        const root = this.#label = new PIXI.Container(), style = { fontFamily: "Signika, Roboto, sans-serif", fill: 0xffffff, align: "center" };
        root.eventMode = "none"; root.zIndex = 6000;
        root.addChild(new PIXI.Graphics(), new PIXI.Text("", { ...style, fontSize: 20, fontWeight: "700" }), new PIXI.Text("", { ...style, fontSize: 15 }));
        (canvas.interface ?? canvas.stage).addChild(root);
      }
      const root = this.#label, [box, head, rest] = root.children, color = MOVE_COLORS[text.mode];
      head.text = text.lines[0]; rest.text = text.lines.slice(1).join("\n");
      head.style.fill = color;
      const w = Math.max(head.width, rest.width) + 20, h = head.height + rest.height + 14;
      head.position.set(-head.width / 2, -h + 6); rest.position.set(-rest.width / 2, -h + 7 + head.height);
      box.clear();
      box.beginFill(0x11151a, 0.88).lineStyle(2, color, 1).drawRoundedRect(-w / 2, -h, w, h, 6).endFill();
      // The same size on screen at any zoom, just over the token.
      const end = path.at(-1);
      root.scale.set(1 / Math.max(0.05, canvas.stage?.scale?.x || 1));
      root.position.set(end.x, end.y - (Number(this.token.h) || 0) / 2 - 10 * root.scale.y);
      root.visible = true;
    }
  };
}

/** Put the ruler in place (once every module has had its say). */
export function registerMoveRuler() {
  Hooks.once("setup", () => {
    const Base = CONFIG.Token?.rulerClass ?? foundry.canvas?.placeables?.tokens?.TokenRuler;
    if (Base) CONFIG.Token.rulerClass = moveRuler(Base);
  });
}
