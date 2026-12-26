import { DecisionCard } from '../../types/content';

/** The long middle of a leadership, and other people's. Three groups:
 *  - trouble brewing: only once a leader's own MPs have begun writing letters
 *    (engine/letters.ts), where the choices quietly add to the pile or thin it
 *  - after a narrow win: the year in which everybody knows how many voted against
 *  - watching a contest: another party is choosing a leader, and the player is asked
 *    to take an interest
 *  The moments inside the player's own contest are in ../contestMoments.ts.
 */
const CHAMBERS = ['uk', 'scotland', 'wales'] as const;

export const LEADERSHIP_LIFE_CARDS: DecisionCard[] = [
  // ---------- trouble brewing ----------
  {
    id: 'lt_dinner',
    title: 'The dinner you were not asked to',
    body: 'Fourteen of your {members} had dinner in a private room last night. It was, they say, a birthday. Nobody can agree whose. {rival} paid the bill, and the bill has reached your office before the people who ate it.',
    tags: ['party', 'serious'],
    weight: 34, cooldownDays: 700,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'murmurs', minSeats: 30, cast: ['rival'] },
    choices: [
      {
        label: 'Ring all fourteen and wish them many happy returns',
        effects: { stats: { partyStanding: 1, profile: -1 }, discontent: -4 },
        outcomeText: 'It takes most of a day. Eleven laugh, two apologise, and one asks how you knew. They have learned that you hear things, which is worth more than being liked.',
      },
      {
        label: 'Have {rival} in for a drink',
        effects: { relationships: [{ kind: 'rival', delta: 8 }] },
        outcomeText: [
          { weight: 3, text: '{rival} is charming, denies everything, and leaves with a promise to be consulted. The next birthday is cancelled.', extra: { discontent: -6 } },
          { weight: 2, text: '{rival} is charming, denies everything, and has told the other thirteen about it before the glasses are washed. In their version you begged.', extra: { stats: { partyStanding: -2 }, discontent: 4 } },
        ],
      },
      {
        label: 'Ignore it: people are allowed to eat',
        effects: { stats: { integrity: 2 }, discontent: 3 },
        outcomeText: 'You say nothing and let it be known that you are saying nothing. There is another birthday the following week, with a bigger table.',
      },
    ],
  },
  {
    id: 'lt_honest_letter',
    title: 'A letter, delivered by hand',
    body: 'One of your steadier {members} closes the door and tells you, to your face, that they have written one of the letters. They thought you should hear it from them. They are not enjoying this at all.',
    tags: ['party', 'serious'],
    weight: 34, cooldownDays: 900,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'murmurs', minSeats: 10 },
    choices: [
      {
        label: 'Ask what would make them take it back',
        effects: { stats: { competence: 2 } },
        outcomeText: [
          { weight: 3, text: 'They have a list, and it is short and fair. You do the first thing on it before the week is out. The letter is withdrawn, and two others with it.', extra: { stats: { partyStanding: 2 }, discontent: -8 } },
          { weight: 1, text: 'They think about it for a long time and say, kindly, that it is not really something you could do. You thank them. It is a quiet walk home.', extra: { discontent: 2 } },
        ],
      },
      {
        label: 'Thank them, and leave it there',
        effects: { stats: { integrity: 4 }, discontent: -2 },
        outcomeText: 'You shake hands. By the evening the story going round is that you took it well, which does you more good than a speech would have.',
      },
      {
        label: 'Tell them exactly what you think of them',
        effects: { stats: { profile: 1, partyStanding: -3 }, discontent: 6 },
        outcomeText: 'It is a very satisfying four minutes. Everyone hears about it, including several people who had not made up their minds until now.',
      },
    ],
  },
  {
    id: 'lt_whips_list',
    title: 'The whip\'s list',
    body: '{whip} has been counting, in pencil, and would like to show you the result. There are names on it you expected and three you did not. "I would do something," {whip} says, "and I would do it before the weekend."',
    speaker: 'chiefWhip',
    tags: ['party', 'crisis', 'serious'],
    weight: 46, cooldownDays: 700,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'plot', minSeats: 30, cast: ['chiefWhip'] },
    choices: [
      {
        label: 'See them one at a time, with the kettle on',
        effects: { stats: { partyStanding: 2, competence: -1 }, discontent: -7 },
        outcomeText: 'Nineteen cups of tea in two days. Most of them want something small, and several only wanted to be asked. The pencil list gets shorter. Your diary does not recover until the recess.',
      },
      {
        label: 'Let the whips lean on them',
        effects: { stats: { integrity: -3 } },
        outcomeText: [
          { weight: 1, text: 'Certain visits to certain warm countries are mentioned. Certain letters are withdrawn. Nobody writes any of it down, and it holds.', extra: { discontent: -10 } },
          { weight: 1, text: 'One of them records the conversation. It is on the radio by breakfast, and the whip\'s pencil is needed again by lunch.', extra: { stats: { partyStanding: -3 }, pollingShock: { party: 'own', delta: -0.4 }, discontent: 7 } },
        ],
      },
      {
        label: 'Dare them to get on with it',
        effects: { stats: { profile: 4 }, discontent: 14 },
        outcomeText: 'You tell the cameras that anyone who wants your job knows where to send the form. It is a fine clip. It is also, several of them decide, an invitation.',
      },
    ],
  },
  {
    id: 'lt_rule_yourself_out',
    title: 'The question on the sofa',
    body: '{rival} was asked four times on breakfast television whether they wanted your job. They said they were "entirely focused" on theirs, that there was "no vacancy", that you had their "full support", and then they smiled for slightly too long.',
    speaker: 'rival',
    tags: ['media', 'party'],
    weight: 46, cooldownDays: 700,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'plot', minSeats: 10, cast: ['rival'] },
    choices: [
      {
        label: 'Offer them something big enough to keep them busy',
        effects: { stats: { partyStanding: 1, integrity: -2 }, relationships: [{ kind: 'rival', delta: 14 }], discontent: -7 },
        outcomeText: '{rival} accepts with a show of reluctance that fools nobody. Their supporters stop briefing, for now, because they would be briefing against their own promotion.',
      },
      {
        label: 'Ask your friends to laugh about it',
        effects: { stats: { profile: 2 }, relationships: [{ kind: 'rival', delta: -8 }] },
        outcomeText: [
          { weight: 1, text: 'By Thursday there is a video of the smile set to music, and {rival} has gone to visit the constituency. It is hard to plot while people are humming at you.', extra: { discontent: -6 } },
          { weight: 1, text: 'The jokes are traced to your office within the hour. The story is no longer that {rival} wants your job. It is that you are worried about it.', extra: { stats: { partyStanding: -2 }, discontent: 5 } },
        ],
      },
      {
        label: 'Say they would make a fine leader one day',
        effects: { stats: { integrity: 3, profile: 1 }, discontent: -2 },
        outcomeText: 'You say it warmly, in public, and leave a small pause before "one day". {rival} thanks you. The pause is analysed for a week.',
      },
    ],
  },

  // ---------- after a narrow win ----------
  {
    id: 'lw_guessing_names',
    title: 'The names are guessable',
    body: 'The vote was secret, which has not stopped anyone. Your office has worked out who voted against you, to within about six, and there is a spreadsheet. {whip} would like to know what it is for.',
    tags: ['party', 'serious'],
    weight: 60, cooldownDays: 900,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'wounded', minSeats: 30, cast: ['chiefWhip'] },
    choices: [
      {
        label: 'Delete it, and tell everyone you have',
        effects: { stats: { integrity: 4, partyStanding: 2 }, discontent: -5 },
        outcomeText: 'You announce that you do not know who voted which way and do not wish to. This is not true, but it is generous, and several people on the list are visibly nicer to you in the corridor.',
      },
      {
        label: 'Use it at the next reshuffle, and say nothing',
        effects: { stats: { competence: 2, integrity: -3 }, discontent: 2 },
        outcomeText: 'You say nothing at all. Over the following months a number of promising careers become less promising, and nobody can prove a thing.',
      },
      {
        label: 'Take the whip from the ringleaders',
        effects: { stats: { profile: 3, partyStanding: -3 } },
        outcomeText: [
          { weight: 1, text: 'Three of them are out by teatime. It is brutal, and briefly it works: the rest discover how fond they are of being inside.', extra: { discontent: -8 } },
          { weight: 1, text: 'You throw out three and make martyrs of all of them. Two of your six wrong guesses were among the three.', extra: { stats: { competence: -2 }, discontent: 9 } },
        ],
      },
    ],
  },
  {
    id: 'lw_price_of_staying',
    title: 'The price of staying',
    body: '{ally} voted for you and wants you to know what it cost. They will stay on your front bench, they say, and say so in public, if you drop the one policy they have never been able to defend. It is the policy you are best known for.',
    speaker: 'ally',
    tags: ['party', 'policy', 'serious'],
    weight: 60, cooldownDays: 900,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'wounded', minSeats: 10, cast: ['ally'] },
    choices: [
      {
        label: 'Drop it, and call it listening',
        effects: { stats: { integrity: -5, partyStanding: 3 }, relationships: [{ kind: 'ally', delta: 10 }], pollingShock: { party: 'own', delta: -0.3 }, discontent: -8 },
        outcomeText: '{ally} does the morning round and calls you a leader who listens. The word "listens" is doing a great deal of work, and so, for once, is {ally}.',
      },
      {
        label: 'Refuse: it is why you are here',
        effects: { stats: { integrity: 4 }, relationships: [{ kind: 'ally', delta: -10 }] },
        outcomeText: [
          { weight: 2, text: '{ally} stays anyway, having nowhere better to go, and is cool with you until the summer. You keep the policy and most of your self-respect.' },
          { weight: 1, text: '{ally} goes, with a letter that is mostly about loyalty. It is read out on the news by somebody trying not to enjoy it.', extra: { stats: { partyStanding: -3 }, discontent: 7 } },
        ],
      },
      {
        label: 'Set up a review with {ally} in the chair',
        effects: { stats: { competence: 1, profile: -2 }, relationships: [{ kind: 'ally', delta: 4 }], discontent: -3 },
        outcomeText: 'The review will report in a year. That is also when your {members} are allowed to try again, a coincidence nobody is rude enough to mention.',
      },
    ],
  },
  {
    id: 'lw_relaunch',
    title: 'The relaunch',
    body: 'Your team have booked a factory. There will be a backdrop, a slogan and forty people in hard hats, and you will stand in front of them and be renewed. "It draws a line," says your head of communications, who has drawn four already this year.',
    tags: ['media', 'party'],
    weight: 60, cooldownDays: 900,
    requires: { arena: [...CHAMBERS], minTier: 5, letters: 'wounded', minSeats: 10 },
    choices: [
      {
        label: 'Do it properly, with something new to say',
        effects: { stats: { competence: 1 } },
        outcomeText: [
          { weight: 1, text: 'There is an actual announcement in it, and the hard hats clap at the right places. For three days people argue about the policy and not about you. It feels like a holiday.', extra: { stats: { profile: 4 }, pollingShock: { party: 'own', delta: 0.7 }, discontent: -6 } },
          { weight: 1, text: 'The forklift behind you starts reversing during the passage on momentum. Nobody hears the policy. Everybody hears the beeping.', extra: { stats: { profile: -3 }, pollingShock: { party: 'own', delta: -0.3 }, discontent: 3 } },
        ],
      },
      {
        label: 'Cancel it and go and talk to your own side',
        effects: { stats: { partyStanding: 3, profile: -1 }, discontent: -5 },
        outcomeText: 'You spend the day in the tea room, being complained at by people who did not expect you to stay for a second cup. The factory sends a very understanding email.',
      },
    ],
  },

  // ---------- watching a contest ----------
  {
    id: 'lc_who_do_you_fear',
    title: 'Which one frightens you?',
    body: 'There is a contest to lead {contestparty}, and {journalist} is asking everyone on your side the same thing off the record: which of them would you least like to face? You think it is {contestfront}. You would quite like it not to be {contestfront}.',
    speaker: 'journalist',
    tags: ['media', 'party'],
    weight: 42, cooldownDays: 1000,
    requires: { arena: [...CHAMBERS], contestElsewhere: true },
    choices: [
      {
        label: 'Say you are terrified of {contestother}',
        effects: { stats: { integrity: -2 } },
        outcomeText: [
          { weight: 1, text: 'It is in the paper by the weekend: opponents dread {contestother}. A few of their members believe it. You have done almost nothing and it is the most useful thing you have done all month.', extra: { stats: { partyStanding: 3 } } },
          { weight: 1, text: '{journalist} prints it as what it is, an obvious plant, with a description of the source that fits you and about two other people.', extra: { stats: { profile: -2 }, relationships: [{ kind: 'journalist', delta: -6 }] } },
        ],
      },
      {
        label: 'Tell the truth',
        effects: { stats: { integrity: 2 }, relationships: [{ kind: 'journalist', delta: 6 }] },
        outcomeText: 'You say {contestfront}, and why. {journalist} looks surprised and writes it down carefully. Being straight with them is a small investment, and those have come good before.',
      },
      {
        label: 'Say it is a matter for them',
        effects: { stats: { competence: 1 } },
        outcomeText: 'You say it is a matter for {contestparty}. {journalist} closes the notebook, thanks you, and asks somebody more interesting.',
      },
    ],
  },
  {
    id: 'lc_friend_across_the_aisle',
    title: 'A friend on the other side',
    body: 'Someone you have quietly liked for years is working on {contestfront}\'s campaign to lead {contestparty}, and has a favour to ask. Would you attack {contestfront}, hard, in {house} this week? Nothing would do them more good with their members than being hated by you.',
    tags: ['westminster', 'funny'],
    weight: 42, cooldownDays: 1400,
    requires: { arena: [...CHAMBERS], contestElsewhere: true },
    choices: [
      {
        label: 'Oblige, with feeling',
        effects: { stats: { profile: 4, integrity: -2 } },
        outcomeText: 'You call {contestfront} a danger to the country. They are thrilled. Your own side is thrilled. It may be the only thing the two parties agree on all year, and neither of them knows it.',
      },
      {
        label: 'Attack {contestother} by mistake',
        effects: { stats: { profile: 2 } },
        outcomeText: 'You go for {contestother} with everything you have, and they climb four points with the members by the weekend. Your friend sends you a message consisting entirely of punctuation.',
      },
      {
        label: 'Decline, and buy them a drink',
        effects: { stats: { integrity: 2, constituencyApproval: 1 } },
        outcomeText: 'You say no. They say they had to ask. You have a drink and complain about your own leaders in strict rotation, and it is the best conversation either of you has had in weeks.',
      },
    ],
  },
  {
    id: 'lc_the_disappointed',
    title: 'The candidate who will not win',
    body: '{contestother} is going to lose the contest to lead {contestparty}, and knows it, and has been seen having a long lunch with one of yours. They are not going to cross the floor. They would like people to wonder. Your whips would like you to help people wonder.',
    tags: ['party', 'westminster'],
    weight: 42, cooldownDays: 1400,
    requires: { arena: [...CHAMBERS], contestElsewhere: true },
    choices: [
      {
        label: 'Be photographed holding the door for them',
        effects: { stats: { profile: 3 }, pollingShock: { party: 'own', delta: 0.3 } },
        outcomeText: 'You hold a door. There is a photograph. It means nothing whatever and it runs for two days, during which {contestparty} talks about loyalty and not about anything else.',
      },
      {
        label: 'Tell the whips to leave them alone',
        effects: { stats: { integrity: 3, partyStanding: -1 } },
        outcomeText: 'You say that losing in public is bad enough without being used as a prop. The whips think this is sweet, which is not a compliment. {contestother} hears about it somehow and nods to you for years.',
      },
    ],
  },
];
