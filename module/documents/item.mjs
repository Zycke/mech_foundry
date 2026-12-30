/**
 * Extend the base Item document for Mech Foundry system
 * @extends {Item}
 */
export class MechFoundryItem extends Item {

  /**
   * Item types that can have effects and be equipped
   */
  static EQUIPPABLE_TYPES = ['weapon', 'armor', 'electronics', 'healthcare', 'prosthetics'];

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /** @override */
  prepareData() {
    super.prepareData();
  }

  /** @override */
  prepareDerivedData() {
    super.prepareDerivedData();
    if (this.type === 'weapon') this._applyActiveWeaponMode();
  }

  /**
   * Multi-mode weapons (e.g. the Federated-Barrett M42B, Ebony Assault Rifle)
   * store one profile per firing mode in `system.modes` and a selected index in
   * `system.activeMode`. Overlay the active mode's combat stats onto the derived
   * top-level fields so the attack resolver, sheet and chat all use the selected
   * mode without any further changes. No-op for single-mode weapons.
   *
   * NOTE: this must be a regular (prototype) method, not a `#private` one —
   * Foundry's DataModel base constructor calls prepareData()/prepareDerivedData()
   * before a subclass's private methods are installed on the instance, so a
   * private call here throws "Receiver must be an instance of class".
   */
  _applyActiveWeaponMode() {
    const s = this.system;
    const modes = Array.isArray(s.modes) ? s.modes : [];
    if (!modes.length) { s.activeModeName = ''; return; }
    const i = Math.max(0, Math.min(Number(s.activeMode) || 0, modes.length - 1));
    const m = modes[i];
    if (!m) { s.activeModeName = ''; return; }
    if (m.ap != null) s.ap = m.ap;
    if (m.apFactor != null) s.apFactor = m.apFactor;
    if (m.bd != null) s.bd = m.bd;
    if (m.bdFactor != null) s.bdFactor = m.bdFactor;
    if (m.range) s.range = { ...s.range, ...m.range };
    if (m.shots != null) s.ammo = { ...s.ammo, max: m.shots };
    if (m.pps != null) s.pps = m.pps;
    if (m.burst != null) s.burstRating = m.burst;
    if (m.recoil != null) s.recoil = m.recoil;
    if (m.subduing != null) s.subduing = m.subduing;
    s.activeModeName = m.name || `Mode ${i + 1}`;
  }

  /* -------------------------------------------- */
  /*  Equipment Status                            */
  /* -------------------------------------------- */

  /**
   * Check if this item is currently equipped
   * @returns {boolean}
   */
  get isEquipped() {
    // carryStatus is the single source of truth for equipped state across all
    // equippable types. The legacy `equipped` boolean on armor is vestigial.
    return this.system.carryStatus === 'equipped';
  }

  /* -------------------------------------------- */
  /*  Armor Damage System                         */
  /* -------------------------------------------- */

  /**
   * Check if this armor item is damaged
   * @returns {boolean}
   */
  get isDamaged() {
    if (this.type !== 'armor') return false;
    return (this.system.armorDamage || 0) > 0;
  }

  /**
   * Get the current BAR values after damage reduction
   * @returns {Object} Object with m, b, e, x values
   */
  getCurrentBAR() {
    if (this.type !== 'armor') return { m: 0, b: 0, e: 0, x: 0 };

    const damage = this.system.armorDamage || 0;
    const bar = this.system.bar || { m: 0, b: 0, e: 0, x: 0 };

    return {
      m: Math.max(0, bar.m - damage),
      b: Math.max(0, bar.b - damage),
      e: Math.max(0, bar.e - damage),
      x: Math.max(0, bar.x - damage)
    };
  }

  /**
   * Get the maximum BAR values (undamaged)
   * @returns {Object} Object with m, b, e, x values
   */
  getMaxBAR() {
    if (this.type !== 'armor') return { m: 0, b: 0, e: 0, x: 0 };
    return this.system.bar || { m: 0, b: 0, e: 0, x: 0 };
  }

  /**
   * Apply damage to this armor
   * @param {number} amount Amount of damage to apply
   */
  async applyArmorDamage(amount) {
    if (this.type !== 'armor') return;

    const currentDamage = this.system.armorDamage || 0;
    const newDamage = currentDamage + amount;

    await this.update({ 'system.armorDamage': newDamage });

    ui.notifications.warn(`${this.name} takes ${amount} armor damage! (Total: ${newDamage})`);
    return newDamage;
  }

  /**
   * Levels of damage that matter: BAR can't fall below 0, so damage past the
   * armor's best BAR needs no repair of its own.
   */
  get armorDamageLevels() {
    if (this.type !== 'armor') return 0;
    const best = Math.max(0, ...Object.values(this.getMaxBAR()).map(v => Number(v) || 0));
    return Math.min(Number(this.system.armorDamage) || 0, best || Infinity);
  }

  /** Repair this armor by some levels (each gives back 1 BAR), or completely. */
  async repairArmor(levels = Infinity) {
    if (this.type !== 'armor') return;
    await this.update({ 'system.armorDamage': Math.max(0, this.armorDamageLevels - levels) });
  }

  /** Spoil this armor for good: every BAR it can be repaired to drops by this much. */
  async spoilArmor(amount = 1) {
    if (this.type !== 'armor' || !amount) return;
    const max = this.getMaxBAR();
    await this.update(Object.fromEntries(Object.keys(max).map(k => [`system.bar.${k}`, Math.max(0, (Number(max[k]) || 0) - amount)])));
  }

  /**
   * Check if this armor covers a specific location
   * @param {string} location The location to check (head, torso, leftArm, rightArm, leftLeg, rightLeg)
   * @returns {boolean}
   */
  coversLocation(location) {
    if (this.type !== 'armor') return false;

    const coverage = this.system.coverage || {};

    // Map specific locations to coverage categories
    const locationMap = {
      'head': 'head',
      'torso': 'torso',
      'leftArm': 'arms',
      'rightArm': 'arms',
      'leftLeg': 'legs',
      'rightLeg': 'legs',
      'arms': 'arms',
      'legs': 'legs'
    };

    const coverageKey = locationMap[location] || location;
    return coverage[coverageKey] === true;
  }
}
