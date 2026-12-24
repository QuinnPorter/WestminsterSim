import { DecisionCard } from '../../types/content';

/** Leading a wing of the party: an occasional invitation to chair the caucus
 *  that already speaks for it, and a few small moments for whoever does. Light
 *  flavour on purpose. */
export const CAUCUS_CARDS: DecisionCard[] = [
  {
    id: 'cau_invitation',
    title: 'A quiet word in the tearoom',
    body: 'The {caucus} needs a new chair. It is not much of a job: a monthly meeting, a mailing list, a view on everything. But its members vote together when it matters, and three of them have pulled up chairs around your table. They think it should be you.',
    tags: ['party', 'westminster'],
    weight: 9, cooldownDays: 900,
    requires: { caucus: 'invitable' },
    choices: [
      {
        label: 'Take the chair',
        effects: { trigger: 'takeCaucus' },
        outcomeText: 'You are elected unopposed, on a show of hands, in a committee room with the heating off. The whips have a note of it before you reach the corridor.',
      },
      {
        label: 'Stay a free agent',
        effects: { relationships: [{ kind: 'chiefWhip', delta: 2 }] },
        outcomeText: 'You thank them and say you would rather not be anyone\'s spokesman but your own. They nod, finish their tea, and move to the next table.',
      },
    ],
  },
  {
    id: 'cau_dinner',
    title: 'The {caucus} dines',
    body: 'Your annual dinner: a private room, a set menu, and enough members of the {caucus} to make the lobby count heads. A guest speaker is expected. So, someone has pointed out, is a journalist at the next table.',
    tags: ['party', 'media'],
    weight: 9, cooldownDays: 540,
    requires: { caucus: 'leading' },
    choices: [
      {
        label: 'Give them a speech worth leaking',
        effects: { stats: { profile: 3 }, relationships: [{ kind: 'leader', delta: -3 }] },
        outcomeText: 'You say what the room came to hear, and by breakfast everyone else has heard it too. "Not a leadership speech," you tell the radio, which is what people say about leadership speeches.',
      },
      {
        label: 'Keep it convivial',
        effects: { stats: { partyStanding: 3 } },
        outcomeText: 'You toast the party, the kitchen and the leader, in that order. Nobody writes a word about it, and several colleagues decide you are easier company than they had been told.',
      },
    ],
  },
  {
    id: 'cau_letter',
    title: 'A letter to the leader',
    body: 'The {caucus} wants to write to {leader} about the direction of the party. The draft is two pages long and polite in the way that a raised eyebrow is polite. As chair, yours would be the first signature.',
    tags: ['party', 'policy'],
    weight: 9, cooldownDays: 540,
    requires: { caucus: 'leading' },
    choices: [
      {
        label: 'Sign it and publish it',
        effects: { stats: { profile: 3, integrity: 2 }, relationships: [{ kind: 'leader', delta: -5 }] },
        outcomeText: 'It leads the politics page for a day. {leader} replies in public with warm words about a broad church, and in private with none at all.',
      },
      {
        label: 'Take it round in person',
        effects: { stats: { partyStanding: 2 }, relationships: [{ kind: 'leader', delta: 3 }] },
        outcomeText: 'You talk {leader} through it over bad coffee. One paragraph turns up, reworded, in a speech a month later. Your members claim it as a triumph and you do not correct them.',
      },
    ],
  },
  {
    id: 'cau_off_message',
    title: 'One of yours',
    body: 'A member of the {caucus} has gone on the radio and said, in the group\'s name, something the group has never discussed and most of it does not think. {whip} would like to know whether you run this outfit or merely host it.',
    speaker: 'chiefWhip',
    tags: ['party', 'media'],
    weight: 9, cooldownDays: 540,
    requires: { caucus: 'leading' },
    choices: [
      {
        label: 'Slap them down',
        effects: { stats: { competence: 1 }, relationships: [{ kind: 'chiefWhip', delta: 4 }, { kind: 'ally', delta: -2 }] },
        outcomeText: 'A one-line statement, an apology by teatime. {whip} is satisfied. A few of your members start checking with you before they breathe, which is not quite what you wanted either.',
      },
      {
        label: 'Stand by your member',
        effects: { stats: { integrity: 2 }, relationships: [{ kind: 'chiefWhip', delta: -4 }, { kind: 'ally', delta: 3 }] },
        outcomeText: 'You say the {caucus} is a place for free discussion, and that this was some. The whips underline your name. Your members, who had been expecting the opposite, remember it.',
      },
    ],
  },
];
