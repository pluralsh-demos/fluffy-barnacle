'use strict';
// Palm Heat board: 32 squares, corners at 0, 8, 16, 24.
// rent[] = [no upgrades, 1, 2, 3 stash houses, 4 = Empire].

const GROUPS = {
  gator:   { name: 'Gator Flats',   color: '#7A5C3E', upgrade: 50 },
  strip:   { name: 'Strip Mall Mile', color: '#3FA9DB', upgrade: 50 },
  neon:    { name: 'Neon Boulevard', color: '#F2557F', upgrade: 100 },
  port:    { name: 'Port District', color: '#F39319', upgrade: 100 },
  keys:    { name: 'Palm Keys',     color: '#23994A', upgrade: 150 },
  skyline: { name: 'Skyline Row',   color: '#3D3BB8', upgrade: 200 },
};

const S = (o) => o;
const SQUARES = [
  S({ type: 'payday', name: 'Payday' }),
  S({ type: 'front', group: 'gator', name: 'Bait & Tackle', price: 60, rent: [2, 10, 30, 90, 250] }),
  S({ type: 'burner', name: 'Burner Phone' }),
  S({ type: 'front', group: 'gator', name: 'Airboat Tours', price: 60, rent: [4, 20, 60, 180, 320] }),
  S({ type: 'tax', name: 'Tow Yard Fee', amount: 100 }),
  S({ type: 'marina', name: 'Mangrove Marina', price: 200 }),
  S({ type: 'front', group: 'strip', name: 'Pawn Palace', price: 100, rent: [6, 30, 90, 270, 400] }),
  S({ type: 'front', group: 'strip', name: 'Vape Lounge', price: 100, rent: [6, 30, 90, 270, 400] }),
  S({ type: 'lockup', name: 'County Lockup' }),
  S({ type: 'front', group: 'strip', name: 'Gold Car Wash', price: 120, rent: [8, 40, 100, 300, 450] }),
  S({ type: 'utility', name: 'Cell Tower', price: 150 }),
  S({ type: 'front', group: 'neon', name: 'Tattoo Studio', price: 140, rent: [10, 50, 150, 450, 625] }),
  S({ type: 'heist', name: 'Armored Truck', payout: 150 }),
  S({ type: 'front', group: 'neon', name: 'Rooftop Club', price: 160, rent: [12, 60, 180, 500, 700] }),
  S({ type: 'marina', name: 'Causeway Docks', price: 200 }),
  S({ type: 'feed', name: 'The Feed' }),
  S({ type: 'beach', name: 'Beach Party' }),
  S({ type: 'front', group: 'port', name: 'Shipping Yard', price: 180, rent: [14, 70, 200, 550, 750] }),
  S({ type: 'burner', name: 'Burner Phone' }),
  S({ type: 'front', group: 'port', name: 'Fish Market', price: 180, rent: [14, 70, 200, 550, 750] }),
  S({ type: 'front', group: 'port', name: 'Container Bar', price: 200, rent: [16, 80, 220, 600, 800] }),
  S({ type: 'marina', name: 'Port Marina', price: 200 }),
  S({ type: 'tax', name: 'Lawyer Retainer', amount: 75 }),
  S({ type: 'heist', name: 'Jewelry Store', payout: 250 }),
  S({ type: 'busted', name: 'Checkpoint' }),
  S({ type: 'front', group: 'keys', name: 'Beach Motel', price: 260, rent: [22, 110, 330, 800, 975] }),
  S({ type: 'front', group: 'keys', name: 'Yacht Club', price: 280, rent: [24, 120, 360, 850, 1025] }),
  S({ type: 'utility', name: 'Power Plant', price: 150 }),
  S({ type: 'feed', name: 'The Feed' }),
  S({ type: 'marina', name: 'Keys Ferry', price: 200 }),
  S({ type: 'front', group: 'skyline', name: 'Penthouse Tower', price: 350, rent: [35, 175, 500, 1100, 1300] }),
  S({ type: 'front', group: 'skyline', name: 'Casino Resort', price: 400, rent: [50, 200, 600, 1400, 1700] }),
];
SQUARES.forEach((s, i) => { s.i = i; });

const OWNABLE = new Set(['front', 'marina', 'utility']);
const LOCKUP = 8;
const MARINA_RENT = [25, 50, 100, 200];
const UTILITY_MULT = [4, 10];

const RULES = {
  startCash: 1500, payday: 200, bail: 50, bribe: 100, maxHeat: 5, lockupHeat: 2,
  heistTarget: 7, maxLevel: 4, minPlayers: 2, maxPlayers: 6, defaultRounds: 25,
};

// Card effects are data so the engine stays generic.
const FEED = [
  { text: 'Your airboat crash video goes viral. Collect $100 in ad money.', fx: 'collect', amount: 100 },
  { text: 'Livestreaming a gator in a pool. Advance to Airboat Tours.', fx: 'advance', to: 3 },
  { text: 'A doorbell camera caught your plates. Heat +1.', fx: 'heat', amount: 1 },
  { text: 'Brand collab! Every player pays you $50 for a shout-out.', fx: 'collectEach', amount: 50 },
  { text: 'Hurricane season. Pay $40 per stash house and $115 per Empire.', fx: 'repairs', house: 40, empire: 115 },
  { text: 'Payday came early. Advance to Payday.', fx: 'advance', to: 0 },
  { text: 'Ride-share to the nearest marina. If it is owned, pay double.', fx: 'nearest', type: 'marina', mult: 2 },
  { text: 'Your mugshot is trending. Heat +2, but you sell the merch: collect $10 from every player.', fx: 'mugshot', heat: 2, amount: 10 },
  { text: 'Crypto rug pull. Pay $75.', fx: 'pay', amount: 75 },
  { text: 'Missed your exit. Go back 3 squares.', fx: 'back', steps: 3 },
  { text: 'VIP invite. Advance to Casino Resort.', fx: 'advance', to: 31 },
  { text: 'A fan cuts your chase into a highlight reel. Heat -1.', fx: 'heat', amount: -1 },
  { text: 'Florida-style headline about you. Go straight to Lockup.', fx: 'lockup' },
  { text: 'Charity yacht race. Advance to Yacht Club.', fx: 'advance', to: 26 },
];
const BURNER = [
  { text: 'Your cousin needs a getaway driver. Collect $150. Heat +1.', fx: 'job', amount: 150, heat: 1 },
  { text: 'A lawyer owes you one. Keep this card: get out of Lockup free.', fx: 'keep', card: 'lawyer' },
  { text: 'Bail bond scam. Pay $50.', fx: 'pay', amount: 50 },
  { text: 'Dock worker tip. Advance to the nearest marina.', fx: 'nearest', type: 'marina', mult: 1 },
  { text: 'A shell company files your taxes. Collect $100.', fx: 'collect', amount: 100 },
  { text: 'Your ex wants their cut. Pay every player $25.', fx: 'payEach', amount: 25 },
  { text: 'Yard sale of "found" goods. Collect $45.', fx: 'collect', amount: 45 },
  { text: 'Quiet week. Heat -2.', fx: 'heat', amount: -2 },
  { text: 'It was a sting. Go to Lockup.', fx: 'lockup' },
  { text: 'Birthday party. Collect $10 from every player.', fx: 'collectEach', amount: 10 },
  { text: 'Your boat got repossessed. Pay $100.', fx: 'pay', amount: 100 },
  { text: 'An inside man calls. Keep this card: your next heist cannot fail.', fx: 'keep', card: 'inside' },
  { text: 'Cell tower guy needs a favor. Advance to the nearest utility.', fx: 'nearest', type: 'utility', mult: 1 },
  { text: 'Pool cleaning gig pays cash. Collect $25.', fx: 'collect', amount: 25 },
];

const KEEP_CARDS = {
  lawyer: 'Lawyer: get out of Lockup free',
  inside: 'Inside Man: your next heist succeeds',
};

module.exports = { GROUPS, SQUARES, OWNABLE, LOCKUP, MARINA_RENT, UTILITY_MULT, RULES, FEED, BURNER, KEEP_CARDS };
