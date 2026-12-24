import { PartyId, Wing } from '../types/game';

/** The organised groups within a party, by wing: one established caucus, whose
 *  chair may be offered to the player, and three names for a group they found
 *  themselves. All invented, though each is meant to sound like its party. */
interface CaucusNames { established: string; founding: [string, string, string] }

const NAMED: Partial<Record<PartyId, Record<Wing, CaucusNames>>> = {
  con: {
    left: { established: 'One Country Group', founding: ['Compassionate Conservatives', 'Shaftesbury Circle', 'Moderate Blue Network'] },
    centre: { established: 'Conservative Mainstream', founding: ['Blue Future Group', 'Carlton Circle', 'Common Sense Conservatives'] },
    right: { established: 'Sovereignty Research Group', founding: ['Free Enterprise Group', 'True Blue Caucus', 'Taxpayers\' Forum'] },
  },
  lab: {
    left: { established: 'Socialist Campaign Circle', founding: ['Red Clause Group', 'Jarrow Group', 'Labour Roots'] },
    centre: { established: 'Tribune Society', founding: ['New Settlement Group', 'Labour Together Forum', 'Good Work Network'] },
    right: { established: 'Labour Forward', founding: ['Modern Labour Network', 'Labour Heartlands Group', 'Growth and Reform Group'] },
  },
  ld: {
    left: { established: 'Social Liberal Network', founding: ['Beveridge Circle', 'Radical Liberal Group', 'Fair Society Group'] },
    centre: { established: 'Liberal Centre', founding: ['Community Politics Group', 'Liberal Future', 'Yellow Wall Group'] },
    right: { established: 'Orange Papers Group', founding: ['Classical Liberal Circle', 'Open Markets Group', 'Gladstone Group'] },
  },
  snp: {
    left: { established: 'Red Thistle Group', founding: ['Clydeside Group', 'Scottish Social Justice Forum', 'Common Good Caucus'] },
    centre: { established: 'Independence Forward', founding: ['Saltire Group', 'Steady Path Group', 'Civic Scotland Circle'] },
    right: { established: 'Enterprise Scotland Group', founding: ['Tartan Traditionalists', 'North East Caucus', 'Scottish Growth Group'] },
  },
};

/** what a smaller party's groups are called after */
const PREFIX: Partial<Record<PartyId, string>> = {
  green: 'Green', sgp: 'Green', reform: 'Reform', ukip: 'UKIP', brexit: 'Brexit Party', pc: 'Plaid', alba: 'Alba',
};

function namesFor(party: PartyId, wing: Wing): CaucusNames {
  const named = NAMED[party];
  if (named) return named[wing];
  const p = PREFIX[party] ?? 'Backbench';
  switch (wing) {
    case 'left': return { established: `${p} Left Network`, founding: [`${p} Radical Circle`, `${p} Solidarity Group`, `${p} Grassroots Forum`] };
    case 'centre': return { established: `${p} Mainstream`, founding: [`${p} Future Group`, `${p} Unity Circle`, `${p} Forward`] };
    case 'right': return { established: `${p} Right Forum`, founding: [`${p} Enterprise Group`, `${p} Tradition Circle`, `${p} Realists`] };
  }
}

/** the caucus that already speaks for this wing of the party */
export function establishedCaucus(party: PartyId, wing: Wing): string {
  return namesFor(party, wing).established;
}

/** the names offered to a player founding a caucus of their own */
export function foundingNames(party: PartyId, wing: Wing): string[] {
  return namesFor(party, wing).founding;
}
