/**
 * creation-rules.mjs
 * ------------------
 * What the A Time of War life modules rule out or require beyond the simple
 * minimums on the module itself: the affiliations' notes (pp. 64-73) and the
 * requirements the modules state in prose. Kept beside the compendium, which
 * holds what each module grants. Checked by helpers/creation-rules.mjs.
 *
 * Affiliation entry (its `subs` hold the same for a sub-affiliation):
 *   bans       [{ modules, stages, except, unlessTrait }]  modules not open to it
 *   traits     [{ names, unlessTrait }]                    Traits it may not take
 *   fields     [{ only | names, type, unlessTrait }]       Skill Fields it may (not) take
 *   variants   [{ keys, unlessTrait }]                     castes and branches it may not take
 *   phenotypes [keys]                                      phenotypes it may not take
 *   attributes { key: min }                                minimums
 *   needsStage1 { module, unlessTrait | withFieldType }    a Stage 1 module it must take
 *   rankWithinTitle true                                   Rank can't exceed Title
 *   stage2     [names]                                     Stage 4 modules open in place of Stage 2
 *   asFreeborn true                                        Stage 1-2 modules are a Clan freeborn's
 *   effects    [{ trait, max?, erase?, traits }]           further Trait XP that comes with a Trait
 *
 * Module entry:
 *   xp          { names: xp }        XP the character needs in each of these
 *   orXP        { names: xp }        … that stands in for the Field or module it asks for
 *   orTrait     { name: [names] }    Traits that meet a Trait minimum instead
 *   total       { names, tp }        Trait Points needed across these Traits
 *   anyOf       { modules, trait }   one of these modules, or the Trait at 1 TP
 *   notAfter    [names]              Stage 1 modules that rule it out
 *   needsTrait  [names]
 *   subs        [keys]               sub-affiliations it is limited to
 *   phenotypes  [keys]
 *   byCategory  { category: { xp, castes, modules } }
 */

const MILITARY_SCHOOLS = ['Preparatory School', 'Military School'];
const TITLES = ['Title', 'Bloodname'];
const CLAN = {
  traits: [{ names: ['Property', 'Extra Income'] }, { names: TITLES, unlessTrait: 'Citizenship/Trueborn' }]
};
/** Castes and branches only some Clans train. */
const ELEMENTAL_ADVANCED = { keys: ['elemental-adv', 'elemental-advanced'] }, NAVAL = { keys: ['aerospace-naval'] }, PROTOMECH = { keys: ['protomech'] };

export const AFFILIATION_RULES = {
  'Capellan Confederation (House Liao)': {
    bans: [{ modules: ['Military School'], stages: [3], unlessTrait: 'Citizenship' }], stage2: ['Civilian Job']
  },
  'Draconis Combine (House Kurita)': { stage2: ['Civilian Job'] },
  'Federated Suns (House Davion)': { attributes: { int: 4 } }, // both its Natural Aptitudes ask for it
  'Free Worlds League (House Marik)': { effects: [{ trait: /^(implant|prosthetic)/i, traits: { Reputation: -100 } }] },
  'Free Rasalhague Republic': { subs: { 'ghost-bear-dominion': { asFreeborn: true } } },
  'Minor Periphery State': {
    bans: [{ modules: [...MILITARY_SCHOOLS, 'University', 'Military Academy', 'Postgraduate Studies'] }],
    subs: {
      'franklin-fiefs': {
        traits: [{ names: [...TITLES, 'Property'], unlessTrait: 'Citizenship' }],
        fields: [{ type: 'military', only: ['Basic Training', 'Infantry', 'Cavalry'], unlessTrait: 'Citizenship' }]
      },
      'mica-majority': { bans: [{ modules: ['Nobility'] }], traits: [{ names: TITLES }] },
      'rim-collection': { bans: [{ modules: ['Nobility'] }], traits: [{ names: TITLES }] }
    }
  },
  'Major Periphery State': {
    subs: {
      'marian-hegemony': {
        bans: [{ modules: MILITARY_SCHOOLS, stages: [3], unlessTrait: 'Citizenship' }],
        needsStage1: { module: 'Slave', unlessTrait: 'Citizenship' }
      }
    }
  },
  'Deep Periphery': {
    subs: {
      'hanseatic-league': { effects: [{ trait: /^wealth$/i, max: 0, erase: 'Citizenship', traits: { Reputation: -20, 'In For Life': -40 } }] },
      'castilian-principalities': { bans: [{ modules: ['University'] }], rankWithinTitle: true },
      'umayyad-caliphate': {
        needsStage1: { module: 'Nobility', withFieldType: 'military' },
        fields: [{ names: ['Officer', 'MechWarrior'], unlessTrait: 'Title' }],
        effects: [{ trait: /^combat paralysis$/i, traits: { Reputation: -10 } }]
      },
      jarnfolk: {
        bans: [{ modules: ['White Collar', ...MILITARY_SCHOOLS], stages: [3], except: ['Family Training'] }],
        fields: [{ names: ['MechWarrior', 'Pilot – Battle Armor'] }]
      }
    }
  },
  'Invading Clan': {
    ...CLAN,
    subs: {
      'diamond-shark': { variants: [ELEMENTAL_ADVANCED, NAVAL, PROTOMECH] },
      'ghost-bear': { variants: [NAVAL, PROTOMECH], phenotypes: ['aerospace'] },
      'hells-horses': { variants: [NAVAL] },
      'jade-falcon': { variants: [ELEMENTAL_ADVANCED, NAVAL] },
      'nova-cat': { variants: [ELEMENTAL_ADVANCED, NAVAL] },
      'snow-raven': { variants: [ELEMENTAL_ADVANCED] },
      wolf: { variants: [ELEMENTAL_ADVANCED, NAVAL, PROTOMECH] }
    }
  },
  'Homeworld Clan': {
    ...CLAN, variants: [ELEMENTAL_ADVANCED, NAVAL],
    subs: {
      'steel-viper': {
        variants: [PROTOMECH, { keys: ['mechwarrior', 'elemental', 'aerospace', 'warrior-other'], unlessTrait: 'Citizenship/Trueborn' }]
      }
    }
  },
  Independent: {
    subs: {
      antallos: { traits: [{ names: TITLES }], bans: [{ modules: ['Nobility', ...MILITARY_SCHOOLS] }] },
      mercenary: { traits: [{ names: TITLES }] },
      pirate: { traits: [{ names: TITLES }], bans: [{ modules: ['Nobility', ...MILITARY_SCHOOLS] }] },
      spacer: { traits: [{ names: TITLES }] },
      tortuga: { traits: [{ names: TITLES }], bans: [{ modules: ['Nobility', ...MILITARY_SCHOOLS] }] }
    }
  },
  'ComStar / Word of Blake': { traits: [{ names: ['Extra Income', 'Property'] }] }
};

/** Branches with limits of their own: { subs, castes, forbidTraits, attributes }. */
export const VARIANT_RULES = {
  'elemental-advanced': { attributes: { bod: 6, dex: 4, rfl: 4, wil: 4 } },
  'protomech-advanced': { subs: ['blood-spirit'] },
  'warrior-merchant': { subs: ['diamond-shark'], castes: ['warrior', 'merchant'], forbidTraits: ['TDS'] }
};

/** By "stage:name", as Farm and others exist at two stages. */
export const MODULE_RULES = {
  '1:Nobility': { total: { names: ['Title', 'Wealth', 'Property'], tp: 5 } },
  '1:White Collar': { total: { names: ['Wealth', 'Property'], tp: 3 } },
  '1:Trueborn Crèche': { needsTrait: ['Citizenship/Trueborn'] },
  '2:Adolescent Warfare': { notAfter: ['Nobility', 'Trueborn Crèche'] },
  '2:Preparatory School': { notAfter: ['Back Woods', 'Fugitives'] },
  '2:Trueborn Sibko': { needsTrait: ['Citizenship/Trueborn'] },
  '3:Solaris Internship': { xp: { Connections: 200 } },
  '3:Intelligence Operative Training': { xp: { Connections: 200 } },
  '3:Family Training': { anyOf: { modules: MILITARY_SCHOOLS, trait: 'Connections' } },
  '4:Civilian Job': { byCategory: { clan: { castes: ['technician', 'merchant', 'laborer'] } } },
  '4:Explorer': { byCategory: { innerSphere: { xp: { Connections: 150 } }, clan: { castes: ['scientist'] } } },
  '4:Merchant': { orXP: { Negotiation: 50, Administration: 50 } },
  '4:Organized Crime': { byCategory: { clan: { modules: ['Dark Caste'] } } },
  '4:ProtoMech Pilot Training': { subs: ['blood-spirit', 'fire-mandrill', 'goliath-scorpion', 'hells-horses', 'snow-raven'], phenotypes: ['aerospace'] },
  '4:Goliath Scorpion Seeker': { subs: ['goliath-scorpion'] },
  '4:Solaris Insider': { orXP: { Connections: 200 } },
  '4:Travel': { orTrait: { Wealth: ['Extra Income'] } }
};
