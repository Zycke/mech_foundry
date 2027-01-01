/**
 * What else a unit can do just now, as buttons of the command bar: only what applies to it. `phase`: what it belongs to (out of phase a player is told so, the GM is asked);
 * `why`: what is in the way.
 */
import { antiMechAttack, antiMechCapability, dismountCarrier, dropProneShakeOff, jumpShakeOff, mountCapability, mountCarrier, releaseSwarm, removeSwarmers, swarmAttack, swarmDamageBlock, takeOffShakeOff, vehicleShakeOff } from "../helpers/tw-antimech.mjs";
import { attachment, burdened, isInfantry, manipulatorCount, packsOf, swarmersOf } from "../helpers/tw-infantry.mjs";
import { askRide, getOut } from "../helpers/tw-aboard.mjs";
import { jettison, vibroAttack, vibroBlock } from "../helpers/tw-battlesuit.mjs";
import { clearVehicleProblem } from "../helpers/tw-combat.mjs";
import { rollPendingPSR, standUp } from "../helpers/tw-falls.mjs";
import { pendingPSR } from "../helpers/tw-psr.mjs";
import { endTurn, isUp, oneAtATime, phaseBlock } from "../helpers/tw-phase-lock.mjs";
import { nothingLeft } from "../helpers/tw-left.mjs";
import { enterCombat, rollFor } from "../helpers/tw-join.mjs";
import { flies } from "../helpers/tw-aero.mjs";

const M = "Movement", W = "Weapon Attack", P = "Physical Attack";

export function barActions(actor, token) {
  const out = [], add = (key, label, icon, run, o = {}) => out.push({ key, label, icon, run, phase: "", why: "", tip: "", ...o }), combat = game.combat, mine = [...(combat?.combatants ?? [])].find(c => c.actor?.uuid === actor.uuid);
  const at = attachment(actor)?.mode ?? "", troops = isInfantry(actor), s = actor.system;
  if (troops && at === "swarm") {
    add("swarm", "Swarm attack", "fa-person-rifle", () => swarmAttack(actor), { phase: W, why: swarmDamageBlock(actor) ?? "", tip: "Every arm-mounted weapon hits the unit it is on" });
    add("release", "Let go", "fa-person-falling", () => releaseSwarm(actor), { phase: W, tip: "Ends the swarm attack" });
  } else if (troops && at === "ride") add("dismount", "Dismount", "fa-person-falling", () => dismountCarrier(actor), { phase: M });
  else if (troops && at === "inside") add("out", "Get out", "fa-door-open", () => getOut(actor), { phase: M });
  else if (troops) {
    add("antimech", "Anti-'Mech…", "fa-person-rifle", () => antiMechAttack(actor), { phase: W, why: antiMechCapability(actor) ?? "", tip: "A leg or swarm attack on the targeted unit in the same hex, instead of firing" });
    if (actor.type === "battle_armor" && manipulatorCount(actor, "vibroClaw")) add("vibro", "Vibro-claws", "fa-hand-fist", () => vibroAttack(actor), { phase: P, why: vibroBlock(actor) ?? "", tip: "At infantry in the same hex" });
    if (actor.type === "battle_armor" && !mountCapability(actor)) add("mount", "Mount…", "fa-person-arrow-up-from-line", () => mountCarrier(actor), { phase: M, tip: "Ride on the targeted friendly unit" });
    add("ride", "Get in…", "fa-truck-field", () => askRide(actor), { phase: M, tip: "Into a vehicle next to it" });
    if (packsOf(actor).length || burdened(actor)) add("jettison", "Drop packs", "fa-box", () => jettison(actor), { tip: "Weapon packs and launchers that keep it from jumping" });
  }
  if (swarmersOf(actor).length) {
    if (actor.type === "mech") { add("pull", "Pull them off", "fa-hand", () => removeSwarmers(actor), { phase: P, tip: "Instead of a physical attack: a Piloting roll at +4 for each arm" }); add("drop", "Drop prone", "fa-arrow-down", () => dropProneShakeOff(actor), { phase: M, tip: "Throws them off, and the 'Mech falls" }); if (Number(s.movement?.jump) > 0) add("jump", "Shake off by jumping", "fa-person-falling", () => jumpShakeOff(actor), { phase: M, tip: "After jumping: Piloting at +4" }); }
    else if (flies(actor)) add("takeoff", "Take off", "fa-plane-departure", () => takeOffShakeOff(actor), { phase: M, tip: "Throws them off" });
    else if (actor.type === "ground_vehicle") add("erratic", "Erratic maneuvers", "fa-shuffle", () => vehicleShakeOff(actor), { phase: M, tip: "Driving at +4 to shake them off" });
  }
  if (actor.type === "mech" && s.conditions?.prone) add("stand", "Stand up", "fa-person-arrow-up-from-line", () => standUp(actor), { phase: M, tip: "2 MP and a Piloting roll" });
  if (actor.type === "ground_vehicle" && s.conditions?.turretJammed) add("jam", "Clear the turret", "fa-screwdriver-wrench", () => clearVehicleProblem(actor, { jam: true }), { phase: W, tip: "Takes its whole Weapon Attack Phase" });
  if (actor.type === "mech" && pendingPSR(actor)) add("psr", "Roll Piloting", "fa-person-falling", () => rollPendingPSR(actor), { main: true, tip: "A Piloting Skill Roll is waiting" });
  // The encounter.
  if (combat && !mine && token?.document?.parent && !token.air) add("join", "Join the encounter", "fa-plus", () => enterCombat([token.document]), { main: true });
  else if (mine && !Number.isFinite(mine.initiative)) add("initiative", "Roll initiative", "fa-dice-d6", () => rollFor([mine]), { main: true, tip: "Once for the whole fight" });
  if (isUp(actor) && oneAtATime()) { const left = nothingLeft(actor); add("end", "End turn", "fa-flag-checkered", () => endTurn(actor), { main: !!left, tip: left ? `Nothing left to do: ${left}` : "On to the next unit" }); }
  return out.map(a => ({ ...a, late: a.phase ? phaseBlock(actor, a.phase) ?? "" : "" })).map(a => ({ ...a, title: a.late || a.why || a.tip, off: !!a.why || (!!a.late && !game.user.isGM) }));
}
