/**
 * Record-sheet import UI: an "Import MegaMek Units" button in the Actors
 * sidebar opens a dialog for .mtf / .blk files (or pasted text); each file
 * becomes a new unit actor, the import notes are whispered to the user, and
 * MegaMek's pictures are fetched for the new units (megamek-sprites.mjs).
 * Units can go into a compendium instead (a whole folder of files at once), and
 * a unit that is already in the world can be brought up to date.
 */
import { parseUnitFile } from "./megamek-import.mjs";
import { SPRITE_FLAG, applySprites, fetchSpritesForWorld, spriteFlags } from "./megamek-sprites.mjs";

const { DialogV2 } = foundry.applications.api;
const loc = (key) => game.i18n.localize(`MECHFOUNDRY.Sprites.${key}`);
const spritesOn = () => { try { return game.settings.get("mech-foundry", "importMegaMekSprites") !== false; } catch { return true; } };
const esc = (t) => foundry.utils.escapeHTML?.(String(t)) ?? String(t);

/** Add the import button to the Actors directory header. */
export function registerMegaMekImport() {
  // A unit brought in from a compendium gets its picture now.
  Hooks.on("createActor", (actor, _options, userId) => {
    if (userId === game.user.id && !actor.pack && actor._stats?.compendiumSource && actor.flags?.["mech-foundry"]?.[SPRITE_FLAG] && spritesOn()) applySprites([actor]);
  });
  Hooks.on("renderActorDirectory", (app, element) => {
    const root = element instanceof HTMLElement ? element : element?.[0];
    if (!root || !game.user.can?.("ACTOR_CREATE") || root.querySelector(".mf-import-megamek")) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "mf-import-megamek";
    button.innerHTML = '<i class="fas fa-file-import"></i> Import MegaMek Units';
    button.title = "Create unit actors from MegaMek .mtf / .blk files";
    button.addEventListener("click", (ev) => { ev.preventDefault(); importMegaMekDialog(); });
    const host = root.querySelector(".header-actions") ?? root.querySelector(".directory-header") ?? root;
    host.append(button);
  });
}

/** The import dialog: pick files (or paste one), then create the actors. */
export async function importMegaMekDialog() {
  const folders = (game.folders?.filter(f => f.type === "Actor") ?? [])
    .map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join("");
  const packs = [...(game.packs ?? [])].filter(p => p.documentName === "Actor" && !p.locked && p.metadata?.packageType === "world").map(p => `<option value="pack:${esc(p.collection)}">${esc(p.title ?? p.metadata.label)}</option>`).join("");
  const result = await DialogV2.wait({
    window: { title: "Import MegaMek Units", icon: "fa-solid fa-file-import" },
    position: { width: 520 },
    content: `
      <div class="tw-attack-dialog mf-import-dialog">
        <p>Choose MegaMek unit files — <strong>.mtf</strong> for 'Mechs, <strong>.blk</strong> for combat vehicles and VTOLs,
        aerospace fighters, small craft, DropShips, JumpShips, WarShips, space stations, ProtoMechs, battle armor and conventional infantry — or paste one file's contents.</p>
        <div class="form-group"><label>Files</label><input type="file" name="files" multiple accept=".mtf,.blk" /></div>
        <div class="form-group"><label>…or a whole folder <span class="tw-hint">with everything in it</span></label><input type="file" name="dir" webkitdirectory multiple /></div>
        <div class="form-group stacked"><label>…or paste a file</label><textarea name="text" rows="6"></textarea></div>
        <div class="form-group"><label>Put them in</label><select name="folder"><option value="">The Actors tab</option>${folders ? `<optgroup label="Folders">${folders}</optgroup>` : ""}
          ${game.user.isGM ? `<optgroup label="Compendiums">${packs}<option value="new">New compendium…</option></optgroup>` : ""}</select></div>
        ${game.user.isGM ? '<div class="form-group"><label>Name of the new compendium</label><input type="text" name="pack" value="MegaMek Units" /></div>' : ""}
        <div class="form-group"><label>Units already there <span class="tw-hint">same name and type</span></label><select name="existing"><option value="add">Create another</option><option value="update">Bring them up to date: new design data and no damage; pilot, crew, pictures and notes stay</option><option value="skip">Leave them alone</option></select></div>
        <div class="form-group"><label>${loc("Use")}</label><input type="checkbox" name="sprites" ${spritesOn() ? "checked" : ""} /></div>
        <p class="hint">${loc("Credit")}</p>
        <div class="form-group"><label>${game.i18n.localize("MECHFOUNDRY.Camo.AfterImport")}</label><input type="checkbox" name="camo" /></div>
      </div>`,
    buttons: [
      {
        action: "import", label: "Import", icon: "fa-solid fa-file-import", default: true,
        callback: async (event, button) => {
          const f = button.form.elements;
          const texts = [];
          for (const file of [...(f.files?.files ?? []), ...(f.dir?.files ?? [])].filter(x => /\.(mtf|blk)$/i.test(x.name))) texts.push({ name: file.name, text: await file.text() });
          if (f.text?.value?.trim()) texts.push({ name: "pasted text", text: f.text.value });
          const to = f.folder?.value || "";
          return { texts, folder: /^(pack:|new$)/.test(to) ? null : to || null, pack: to === "new" ? { label: f.pack?.value?.trim() || "MegaMek Units" } : to.startsWith("pack:") ? to.slice(5) : null, existing: f.existing?.value ?? "add", sprites: !!f.sprites?.checked, camo: !!f.camo?.checked };
        }
      },
      { action: "sprites", label: loc("FetchAll"), icon: "fa-solid fa-image" },
      { action: "cancel", label: "Cancel", icon: "fa-solid fa-times" }
    ],
    rejectClose: false
  });
  if (!result || result === "cancel") return;
  if (result === "sprites") return fetchSpritesForWorld();
  if (!result.texts.length) { ui.notifications.warn("No files chosen and nothing pasted."); return; }
  return importMegaMekTexts(result.texts, { folder: result.folder, pack: result.pack, existing: result.existing, sprites: result.sprites, camo: result.camo });
}

/** What a unit keeps when its design is imported again; everything else is as the file has it, undamaged. */
const KEPT = ["pilot", "crew", "attached", "personnel", "cargoSupplies", "elevation"], WEAPON_KEPT = ["animationPath", "animationDuration", "animationShots", "animationSize"];
const CLEARED = { psr: [], breached: [], narc: [], taser: null, stuck: null, phaseDamage: null };

/** The system data of an actor brought up to date from a file. */
export function refreshedSystem(actor, unit) {
  const Doc = Actor.implementation ?? Actor, fresh = new Doc({ name: unit.name, type: unit.type, system: unit.system }), next = foundry.utils.deepClone(fresh.toObject?.().system ?? fresh.system);
  const old = actor.system;
  for (const k of KEPT) if (old[k] !== undefined) next[k] = foundry.utils.deepClone(old[k]);
  if (String(old.biography ?? "").trim()) next.biography = old.biography;
  if (old.gear?.c3Network && next.gear) next.gear.c3Network = old.gear.c3Network;
  for (const w of next.weapons ?? []) {
    const was = (old.weapons ?? []).find(o => o.name === w.name && WEAPON_KEPT.some(k => o[k]));
    if (was) for (const k of WEAPON_KEPT) if (was[k] !== undefined) w[k] = was[k];
  }
  return next;
}

const BATCH = 50, REPORTED = 40;
const breathe = () => new Promise(r => setTimeout(r));

/** The compendium to fill: an id, or { label } for a new one. */
async function openPack(pack) {
  if (!pack) return null;
  if (typeof pack === "string") return game.packs.get(pack) ?? null;
  return foundry.documents.collections.CompendiumCollection.createCompendium({ type: "Actor", label: pack.label });
}

/** Folders by kind of unit inside a compendium: type → folder id. */
async function packFolders(pack, types) {
  const label = (t) => game.i18n?.localize?.(`TYPES.Actor.${t}`) ?? t, out = {};
  for (const t of types) out[t] = pack.folders?.find?.(f => f.name === label(t))?.id;
  const missing = types.filter(t => !out[t]);
  if (missing.length) (await Folder.createDocuments(missing.map(t => ({ name: label(t), type: "Actor" })), { pack: pack.collection })).forEach((f, i) => { out[missing[i]] = f.id; });
  return out;
}

/**
 * Parse and create one actor per file, or bring those already there up to
 * date. Returns { created, updated, failed } and whispers a summary (with each
 * unit's import notes) to the user. The units' pictures follow once the units
 * are there; units in a compendium get theirs when they are brought into the
 * world. `pack`: a compendium's id, or { label } for a new one.
 */
export async function importMegaMekTexts(texts, { folder = null, pack = null, existing = "add", sprites = spritesOn(), camo = false } = {}) {
  const data = [], icons = [], notes = [], failed = [], updates = [];
  let skipped = 0;
  const many = texts.length > BATCH, bar = many ? ui.notifications.info(`Reading ${texts.length} unit files…`, { progress: true }) : null;
  const target = await openPack(pack), there = existing === "add" ? [] : target ? [...await target.getIndex()] : [...game.actors].filter(a => a.isOwner);
  const key = (x) => `${x.type}|${x.name}`, known = new Map(there.map(a => [key(a), a]));
  for (const [i, { name, text }] of texts.entries()) {
    if (many && i % BATCH === 0) { bar?.update?.({ pct: i / texts.length / 2 }); await breathe(); }
    try {
      const unit = parseUnitFile(text, name), title = unit.name || name, was = known.get(key({ type: unit.type, name: title }));
      if (was && existing === "skip") { skipped++; continue; }
      if (was) updates.push([was, { ...unit, name: title }]);
      else {
        data.push({ name: title, type: unit.type, system: unit.system, folder: target ? null : folder, flags: spriteFlags(unit.sprite) });
        icons.push(unit.sprite?.icon);
      }
      notes.push({ file: name, name: title, type: unit.type, warnings: unit.warnings, updated: !!was });
    } catch (err) {
      failed.push({ file: name, error: err.message });
    }
  }
  if (target) { const f = await packFolders(target, [...new Set(data.map(d => d.type))]); for (const d of data) d.folder = f[d.type] ?? null; }
  const created = [];
  for (let i = 0; i < data.length; i += BATCH) {
    created.push(...await Actor.createDocuments(data.slice(i, i + BATCH), target ? { pack: target.collection } : {}));
    if (many) bar?.update?.({ pct: 0.5 + (i + BATCH) / data.length / 2 });
  }
  let updated = 0;
  for (const [entry, unit] of updates) {
    const actor = target ? await target.getDocument(entry._id ?? entry.id) : entry;
    if (!actor) continue;
    await actor.update({ system: refreshedSystem(actor, unit) }, { recursive: false, diff: false });
    await actor.update(Object.fromEntries(Object.entries(CLEARED).filter(([k]) => actor.flags?.["mech-foundry"]?.[k] !== undefined).map(([k, v]) => [`flags.mech-foundry.${k}`, v])));
    updated++;
  }
  bar?.update?.({ pct: 1 });
  const typeLabel = (t) => game.i18n?.localize?.(`TYPES.Actor.${t}`) ?? t, s = (n) => `${n} unit${n === 1 ? "" : "s"}`;
  // A whole library would fill the chat: only units with something to say, and not too many of them.
  const told = notes.length > REPORTED ? notes.filter(n => n.warnings.length).slice(0, REPORTED) : notes;
  const body = [
    ...told.map(n => `<div class="mf-import-unit"><strong>${esc(n.name)}</strong> <em>(${esc(typeLabel(n.type))}, ${esc(n.file)}${n.updated ? ", brought up to date" : ""})</em>
      ${n.warnings.length ? `<ul>${n.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}</div>`),
    ...(told.length < notes.length ? [`<p>Notes for ${told.length} of ${s(notes.length)} shown.</p>`] : []),
    ...failed.slice(0, REPORTED).map(f => `<div class="mf-import-unit failed"><strong>${esc(f.file)}</strong>: not imported — ${esc(f.error)}</div>`)
  ].join("");
  const tally = [`Imported ${s(created.length)}${target ? ` into the compendium ${esc(target.title ?? target.metadata?.label ?? "")}` : ""}`, updated && `${updated} brought up to date`, skipped && `${skipped} already there`, failed.length && `${failed.length} failed`].filter(Boolean).join(", ");
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker(),
    whisper: [game.user.id],
    flavor: "MegaMek Import",
    content: `<div class="mech-foundry mf-import-report"><p>${tally}.</p>${body}</div>`
  });
  if (created.length || updated) ui.notifications.info(`${tally.replace(/, \d+ failed$/, "")}.`);
  if (failed.length) ui.notifications.warn(`${failed.length} file${failed.length === 1 ? "" : "s"} couldn't be imported — see the chat log.`);
  if (sprites && created.length && !target) {
    // (Each new actor belongs to the file at the same place, unless a hook stopped one.)
    const own = created.length === data.length ? created.map((a, i) => [a.id, icons[i]]).filter(([, icon]) => icon) : [];
    await applySprites(created, { icons: new Map(own) });
  }
  if (camo && created.length && !target) (await import("../apps/camo-picker.mjs")).openCamoPicker({ actors: created, label: game.i18n.localize("MECHFOUNDRY.Camo.Imported") });
  return { created, updated, skipped, failed, pack: target };
}
