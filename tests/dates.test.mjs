/** Notes, pay days and journeys in the calendar. Run: node tests/dates.test.mjs */
import { MockDocument, cards, checks, docs, messages, templateData } from './support/foundry-mock.mjs';
import './support/sheet-mock.mjs';

const { eq, done } = checks(), settings = { calendarStart: '3052-01-31', clockDone: 0, calendarNotes: [] }, said = [];
game.settings = { get: (_s, k) => k in settings ? settings[k] : true, set: async (_s, k, v) => { settings[k] = v; } };
game.time = { worldTime: 0, serverTime: 0, advance: async (s) => { game.time.worldTime += s; } };
game.users.activeGM.isSelf = true; Hooks.callAll = (n, ...a) => { if (n === 'mechFoundryDates') said.push(a[0].length); };
class Doc extends MockDocument { testUserPermission() { return true; } }
Object.assign(game.actors, { filter: (f) => [...game.actors].filter(f), find: (f) => [...game.actors].find(f), some: (f) => [...game.actors].some(f) });
const T = await import('../module/helpers/tw-clock.mjs'), D = await import('../module/helpers/tw-dates.mjs'), L = await import('../module/helpers/locations.mjs'), text = (t) => T.isoOf(t).date;
const note = (date, repeat = '', more = {}) => ({ id: date + repeat, date, time: '', title: date, text: '', repeat, secret: false, kind: 'note', ...more }), at = (n, a, b) => D.occurrences(n, D.timeOfIso(a), D.timeOfIso(b)).map(text);

console.log('When a note comes up');
eq(at(note('3052-03-05'), '3052-03-04', '3052-03-05'), ['3052-03-05'], 'once'); eq(at(note('3052-03-05'), '3052-03-05', '3052-04-01'), [], 'not again');
eq(at(note('3052-01-31', 'month'), '3052-01-31', '3052-05-01'), ['3052-02-29', '3052-03-31', '3052-04-30'], 'each month, on its last day when it is shorter');
eq([at(note('3052-02-01', 'week'), '3052-02-20', '3052-03-08'), at(note('3050-02-28', 'year'), '3052-01-01', '3054-01-01')], [['3052-02-22', '3052-02-29', '3052-03-07'], ['3052-02-28', '3053-02-28']], 'weeks and years');
eq(at(note('3000-01-15', 'month'), '3052-02-01', '3052-03-20'), ['3052-02-15', '3052-03-15'], 'also long after it began');

console.log('Journeys');
{
  eq([D.STARS.find(s => s.key === 'G2'), D.STARS.find(s => s.key === 'M9').hours, D.STARS.at(-1)], [{ key: 'G2', days: 9.12, hours: 183 }, 210, { key: 'A0', days: 51.54, hours: 161 }], 'the stars as in the book');
  const j = D.journey({ from: 'G2', to: 'K5', jumps: 3, start: 0, hours: 180, name: 'Hope', place: 'Galatea' }); eq([j.legs.map(l => l.text), Math.round(j.days * 100) / 100], [['Departure, Hope', 'At the jump point, jump 1 of 3', 'Jump 2 of 3', 'Jump 3 of 3', 'Arrival at Galatea, Hope'], 9.12 + 15 + 4.12], 'three jumps, two times recharging on the way');
  eq(Math.round(D.journey({ jumps: 1, start: 0, charged: false }).days * 100) / 100, Math.round((9.12 * 2 + 183 / 24) * 100) / 100, 'with a drive that is empty');
}

console.log('As time passes');
{
  docs.clear(); const base = new Doc({ id: 'Base', type: 'installation', name: 'Base', system: { ...templateData('Actor', 'installation'), personnel: { bayTechs: 7 } } }), co = new Doc({ id: 'Co', type: 'company', name: 'Kestrels', system: { ...templateData('Actor', 'company'), cbills: 12000, locations: [{ actorId: 'Base' }], mtoe: [] }, flags: { 'mech-foundry': { payday: { on: true, day: 1 }, spirit: { on: false } } } });
  eq([L.payroll(co), D.payDays(co, 0, 95 * T.DAY).map(text)], [5600, ['3052-02-01', '3052-03-01', '3052-04-01', '3052-05-01']], 'seven technicians, paid on the first');
  settings.calendarNotes = [note('3052-02-10', '', { time: '14:00', title: 'Contract ends' }), note('3052-02-11', '', { title: 'The ambush', secret: true })];
  await T.advance(12 * T.DAY); eq([co.system.cbills, co.system.financialLedger.length, co.system.financialLedger[0].reason], [6400, 1, 'Salaries, Feb 1, 3052'], 'the salaries are paid, and in the ledger');
  eq([messages.filter(m => /Contract ends/.test(m.content)).length, messages.find(m => /The ambush/.test(m.content))?.whisper?.length > 0, said], [1, true, [2]], 'notes are told, the GM\'s only to the GM');
  await T.advance(50 * T.DAY); eq([co.system.cbills, cards.filter(c => /Nobody has been paid/.test(JSON.stringify(c.context))).length], [800, 1], 'without the money nobody is paid, and it is told');
  await T.advance(60); eq(said.length, 1, 'nothing twice');
}
done('date');
