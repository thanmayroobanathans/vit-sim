// spots.js: the game's data. Real VIT spots to discover, the achievements, the schools (teams) and the capture
// points of Campus Conquest. Pure: no three.js, no DOM. Positions come from data/vit.json via the places list.
//
// Every fact was checked on the web; the source is in the comment on its line. Spots without a fact we could
// confirm have fact: '' (the banner shows the name only). Sources (fetched 2026-12-25):
const SRC = {
  infra: 'https://vit.ac.in/about/infrastructure',
  amen: 'https://vit.ac.in/campuslife/otheramenities',
  hostels: 'https://vit.ac.in/campuslife/hostels',
  sports: 'https://vit.ac.in/campuslife/sports',
  library: 'https://vit.ac.in/academics/library',
  sjt: 'https://vit.ac.in/?p=12513',
  twoBlocks: 'https://vit.ac.in/Inaugurationtwonewbuildings',
  prpR: 'https://www.tribuneindia.com/news/nation/tamil-nadu-cm-mk-stalin-inaugurates-hostel-block-research-park-at-vit-campus-in-vellore-477860',
  vitWiki: 'https://en.wikipedia.org/wiki/Vellore_Institute_of_Technology',
  kpd: 'https://en.wikipedia.org/wiki/Katpadi_Junction_railway_station',
  msv: 'https://en.wikipedia.org/wiki/M._Visvesvaraya',
  kc: 'https://en.wikipedia.org/wiki/Kalpana_Chawla',
  ida: 'https://en.wikipedia.org/wiki/Ida_S._Scudder',
};
export const SOURCES = SRC;

// group: academic | landmark | food | sports | hostel | around. place: the OSM id of the place in data/vit.json.
export const SPOTS = [
  // academic blocks
  { id: 'sjt', place: 'r20995799', group: 'academic', fact: 'Opened on 29 September 2009; home to SCOPE, SCORE and VIT Business School.' }, // SRC.sjt
  { id: 'tt', place: 'r21134208', group: 'academic', fact: 'One of VIT\'s three canteens sits at the centre of campus, near the Technology Tower.' }, // SRC.infra
  { id: 'mb', place: 'r14938176', group: 'academic', fact: 'VIT was founded in 1984 by G. Viswanathan as Vellore Engineering College.' }, // SRC.vitWiki
  { id: 'smv', place: 'r20827200', group: 'academic', fact: 'Named for Sir M. Visvesvaraya: his birthday, 15 September, is Engineers\' Day in India.' }, // SRC.msv
  { id: 'gdn', place: 'r20994538', group: 'academic', fact: 'A stone pillar near GDN, from VEC\'s first four batches, marks 40 years of VIT (25 Jan 2025).' }, // SRC.infra
  { id: 'prp', place: 'w1542862452', group: 'academic', fact: 'Ground plus seven floors, over 60 labs; opened by Chief Minister M.K. Stalin in Feb 2023.' }, // SRC.prpR
  { id: 'mgb', place: 'w741165347', group: 'academic', fact: 'Gandhi Block holds the 462-seat Era Sezhiyan Auditorium.' }, // SRC.infra
  { id: 'cdmm', place: 'w370764917', group: 'academic', fact: 'One of the academic blocks, with MB, GDN, SMV, CBMR, TT, SJT and Gandhi Block.' }, // SRC.infra
  // landmarks
  { id: 'gate', place: 'w1555145366', group: 'landmark', fact: 'Through here: a campus of 372 acres.' }, // SRC.infra
  { id: 'fountain', place: 'n1619807763', group: 'landmark', r: 26, fact: 'VIT became a deemed university in 2001.' }, // SRC.vitWiki
  { id: 'anna', place: 'w1548342976', group: 'landmark', fact: 'Seats 1,800 over 15,436 sq ft, beside the volleyball and basketball courts.' }, // SRC.infra
  { id: 'library', place: 'w93175156', group: 'landmark', fact: '7,770 m² on six floors above the ground floor, with a Braille section.' }, // SRC.library
  { id: 'health', place: 'w370765052', group: 'landmark', fact: 'The Health Centre is open round the clock.' }, // SRC.amen
  { id: 'cts', place: 'w93127404', group: 'landmark', fact: 'CTS sets the rules for VIT\'s computers, Wi-Fi and IT resources.' }, // SRC.infra
  { id: 'subway', place: 'w412268150', group: 'landmark', r: 34, name: 'TT Subway · railway underpass', fact: 'One of two underpasses under the railway, joining the academic side to the hostels.' }, // SRC.amen
  { id: 'lake', place: 'w149737160', group: 'landmark', fact: '' },
  { id: 'wtp', place: 'w1540383299', group: 'landmark', name: 'Water Treatment Plant', fact: 'Campus drinking water is treated on site: a 1,480 KLD plant with softener, UF and RO.' }, // SRC.amen
  // food
  { id: 'foodcourt', place: 'w556538991', group: 'food', fact: 'A 600 m² food court, veg and non-veg at student prices.' }, // SRC.hostels
  { id: 'mess', place: 'n14023423026', group: 'food', r: 30, fact: 'Hostel dining opens at 7:00 AM; night canteens run 10:30 PM to 12:30 AM.' }, // SRC.hostels
  // sports
  { id: 'kcground', place: 'w570870179', group: 'sports', fact: 'Named for Kalpana Chawla, in 1997 the first woman of Indian origin in space.' }, // SRC.kc
  { id: 'stadium', place: 'w741164862', group: 'sports', fact: 'VIT\'s playgrounds and indoor courts cover about 20 acres.' }, // SRC.infra
  { id: 'track', place: 'w149739849', group: 'sports', fact: 'VIT has a 400 m athletics track, and a 200 m track ringed by a futsal field.' }, // SRC.sports
  { id: 'pool', place: 'w93129218', group: 'sports', fact: 'A floodlit standard pool for men; the women\'s hostels have their own.' }, // SRC.sports
  { id: 'indoor', place: 'w669208236', group: 'sports', fact: 'The men\'s hostels have three fitness centres, the women\'s hostels one.' }, // SRC.sports
  { id: 'tennis', place: 'w556538995', group: 'sports', fact: 'VIT\'s tennis courts are floodlit synthetic courts.' }, // SRC.sports
  { id: 'hoops', place: 'w93127677', group: 'sports', fact: 'VIT\'s basketball courts are floodlit, one of them synthetic.' }, // SRC.sports
  { id: 'sjtground', place: 'w1261330130', group: 'sports', fact: 'SJT stands beside the girls\' hostels, this playground and a garden.' }, // SRC.sjt
  // hostels
  { id: 'mhp', place: 'w1539926098', group: 'hostel', fact: 'VIT Vellore has 32 hostel blocks; 21 of them are for men.' }, // SRC.hostels
  { id: 'mhr', place: 'r21116787', group: 'hostel', fact: 'Ground plus 18 storeys for over 1,300 students; opened in Feb 2023.' }, // SRC.prpR
  { id: 'mhq', place: 'r21111598', group: 'hostel', fact: 'A 13-floor block named after Atal Bihari Vajpayee, built for ₹105 crore.' }, // SRC.twoBlocks
  { id: 'teresa', place: 'r21161420', group: 'hostel', fact: 'The ladies\' hostels\' 1,514 rooms are cooled by a central chilled-water plant.' }, // SRC.amen
  { id: 'ida', place: 'r21145439', group: 'hostel', fact: 'Named for Ida Scudder, who started Vellore\'s Christian Medical College in 1918.' }, // SRC.ida
  // around campus
  { id: 'katpadi', place: 'w1167601678', group: 'around', r: 150, fact: 'Station code KPD: the Chennai–Bangalore line meets branches to Gudur and Villupuram.' }, // SRC.kpd
];

export const GROUPS = { academic: 'Academic block', landmark: 'Landmark', food: 'Food', sports: 'Sports', hostel: 'Hostel', around: 'Around campus' };

// Achievements: test(D, spots) on the discovery state D (see discovery.js). Never timed, never required.
const foundIn = (D, spots, g) => spots.filter(s => s.group === g && D.found[s.id]).length;
const allIn = (D, spots, g) => spots.some(s => s.group === g) && spots.filter(s => s.group === g).every(s => D.found[s.id]);
export const ACHIEVEMENTS = [
  { id: 'blocks', name: 'Every block', desc: 'Visit every academic block', test: (D, S) => allIn(D, S, 'academic') },
  { id: 'bike5', name: 'Pedal power', desc: 'Ride the bike 5 km', test: D => D.stats.bikeM >= 5000 },
  { id: 'night', name: 'Night owl', desc: 'See the campus at night', test: D => D.stats.night > 0 },
  { id: 'katpadi', name: 'Platform ticket', desc: 'Walk or ride to Katpadi Junction (no fast travel)', test: D => D.stats.kpdWalk > 0 },
  { id: 'hostels', name: 'Hostel hopper', desc: 'Find 5 hostels', test: (D, S) => foundIn(D, S, 'hostel') >= 5 },
  { id: 'sports', name: 'Sports day', desc: 'Find 5 grounds and courts', test: (D, S) => foundIn(D, S, 'sports') >= 5 },
  { id: 'half', name: 'Halfway there', desc: 'Discover half the spots', test: (D, S) => Object.keys(D.found).length * 2 >= S.length },
  { id: 'all', name: 'Know your VIT', desc: 'Discover every spot', test: (D, S) => S.every(s => D.found[s.id]) },
  { id: 'capture', name: 'Flag bearer', desc: 'Capture a point in Campus Conquest', test: D => D.stats.caps > 0 },
];

// Campus Conquest: VIT schools as teams (names from vit.ac.in's Research Guide Directory,
// https://vit.ac.in/research-guide-directory-2026). Colours chosen to stay apart in both looks.
export const TEAMS = [
  { id: 'SCOPE', name: 'School of Computer Science and Engineering', color: '#4f8cff' },
  { id: 'SENSE', name: 'School of Electronics Engineering', color: '#b06bff' },
  { id: 'SELECT', name: 'School of Electrical Engineering', color: '#ffd23f' },
  { id: 'SMEC', name: 'School of Mechanical Engineering', color: '#ff4f45' },
  { id: 'SCHEME', name: 'School of Chemical Engineering', color: '#2fd07a' },
  { id: 'SBST', name: 'School of Bio Sciences and Technology', color: '#ff8fc8' },
  { id: 'SAS', name: 'School of Advanced Sciences', color: '#38d6d6' },
  { id: 'SCE', name: 'School of Civil Engineering', color: '#ff9a3c' },
];

// Capture points at real landmarks; v = influence per second while held (busier spots are worth more).
export const POINTS = [
  { id: 'sjt', place: 'r20995799', v: 3 }, { id: 'tt', place: 'r21134208', v: 3 }, { id: 'library', place: 'w93175156', v: 3 },
  { id: 'mb', place: 'r14938176', v: 2 }, { id: 'smv', place: 'r20827200', v: 2 }, { id: 'foodcourt', place: 'w556538991', v: 2 },
  { id: 'anna', place: 'w1548342976', v: 2 }, { id: 'prp', place: 'w1542862452', v: 2 }, { id: 'mgb', place: 'w741165347', v: 2 },
  { id: 'gdn', place: 'r20994538', v: 1 }, { id: 'gate', place: 'w1555145366', v: 1 }, { id: 'stadium', place: 'w741164862', v: 1 },
];

// Resolve defs against the places list (buildPlaces(...).list): name, centre and a "near" radius from the footprint.
// Spots whose place is missing are dropped (so a different data file still works).
export function resolveSpots(defs, list) {
  const byId = new Map(list.map(p => [p.id, p]));
  const out = [];
  for (const d of defs) {
    const p = byId.get(d.place); if (!p) continue;
    let x = p.x, z = p.z, r = d.r || 30;
    if (p.rings) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [px, pz] of p.rings[0]) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); z0 = Math.min(z0, pz); z1 = Math.max(z1, pz); }
      x = (x0 + x1) / 2; z = (z0 + z1) / 2; r = d.r || Math.min(160, Math.max(30, Math.hypot(x1 - x0, z1 - z0) / 2 + 15));
    }
    out.push({ ...d, name: d.name || p.name, x, z, r, ring: p.rings ? p.rings[0] : null }); // ring: found within PAD m of it
  }
  return out;
}
