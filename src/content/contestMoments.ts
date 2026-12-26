import { PlayerStats } from '../types/game';

/** One thing goes sideways in every members' campaign: the week between the hustings
 *  and the head-to-head. Which of these it is depends on the day the contest reaches it. */
export interface ContestMoment {
  title: string;
  /** {rival} is the other finalist */
  body: string;
  choices: ContestMomentChoice[];
}

export interface ContestMomentChoice {
  label: string;
  sublabel: string;
  /** the chance it goes well; absent means it always does */
  chance?: number;
  good: ContestMomentOutcome;
  bad?: ContestMomentOutcome;
}

export interface ContestMomentOutcome {
  text: string;
  /** the members' appeal it is worth, as a range */
  members: [number, number];
  stat?: [keyof PlayerStats, number];
}

export const CONTEST_MOMENTS: ContestMoment[] = [
  {
    title: 'The recording',
    body: 'Someone has found a recording of you at nineteen, addressing a student union with enormous confidence about something you now believe the exact opposite of. It is four minutes long. {rival} has "no comment", which is being forwarded widely.',
    choices: [
      {
        label: 'Play it yourself at the next hustings', sublabel: 'could charm them, could go on a bit', chance: 0.6,
        good: { text: 'You play thirty seconds, wince with the audience, and say that you have at least shown you can change your mind. The room is laughing with you by the end of it.', members: [4, 7], stat: ['profile', 2] },
        bad: { text: 'You misjudge how much of it to play. By minute three you are standing next to your younger self while the hall decides which of you it prefers.', members: [-5, -2] },
      },
      {
        label: 'Say you were nineteen', sublabel: 'true, brief, and hard to argue with',
        good: { text: 'You say you were nineteen. Most of the people asking were nineteen once and are not anxious to go into it. It is over by the weekend.', members: [0, 3] },
      },
      {
        label: 'Say it has been edited', sublabel: 'has it, though?', chance: 0.3,
        good: { text: 'As it happens, it has. A missing half-sentence turns up and the story becomes about who cut it. You could not have planned it, and you do not say so.', members: [3, 6] },
        bad: { text: 'The full version is released that evening. It is longer, and worse.', members: [-7, -4], stat: ['integrity', -3] },
      },
    ],
  },
  {
    title: 'The leaflet',
    body: 'Your campaign has printed forty thousand leaflets about {rival}. You are shown one on the train. It is accurate, in the sense that nothing in it is untrue. There is a photograph of their house.',
    choices: [
      {
        label: 'Pulp the lot, and say why', sublabel: 'expensive, and noticed',
        good: { text: 'Forty thousand leaflets go for recycling and you say in public that it is not how you want to win. {rival} thanks you, with difficulty. The members like it more than they would have liked the leaflet.', members: [1, 5], stat: ['integrity', 2] },
      },
      {
        label: 'Send them out and be shocked later', sublabel: 'it might even work', chance: 0.45,
        good: { text: 'They land. {rival} spends five days answering questions about a conservatory. You are, when asked, very disappointed with whoever was responsible.', members: [5, 9], stat: ['integrity', -4] },
        bad: { text: 'A printer talks. The word "shocked" is played back to you over footage of your own agent signing for the boxes.', members: [-9, -5], stat: ['integrity', -4] },
      },
      {
        label: 'Cut the photograph and send the rest', sublabel: 'a compromise nobody will thank you for',
        good: { text: 'The leaflet goes out with a large white space where the house was. People ask what used to be there. On the whole it does its job.', members: [0, 4] },
      },
    ],
  },
  {
    title: 'The backer who wobbles',
    body: 'Your most famous supporter has been seen leaving {rival}\'s campaign office by the back door. They say they were looking for the lavatory. They were in there for fifty minutes.',
    choices: [
      {
        label: 'Put them on stage tonight, beside you', sublabel: 'hard to defect in front of 600 people', chance: 0.65,
        good: { text: 'They are introduced, they are applauded, and they hear themselves say that they have never been surer of anything. That is that.', members: [3, 6] },
        bad: { text: 'They use the microphone to say they are "still listening to both campaigns". Six hundred people turn to look at you.', members: [-6, -3] },
      },
      {
        label: 'Offer them whatever they were offered', sublabel: 'and a little more',
        good: { text: 'It turns out to be a junior ministry and a car. You match the ministry. They decide the car was never the point, and stay.', members: [1, 4], stat: ['integrity', -2] },
      },
      {
        label: 'Let them go, and announce it first', sublabel: 'better to lose a friend than look surprised',
        good: { text: 'You wish them well by press release before they have written theirs. It costs you a name, and saves you a week.', members: [-1, 2], stat: ['competence', 1] },
      },
    ],
  },
  {
    title: 'A question from the third row',
    body: 'A woman in the third row, a member for forty-one years, asks you a question that is not on any of the cards. She has delivered leaflets in the snow for people who then forgot the town existed. Why, she would like to know, should she do it for you? {rival} has just given her an answer about investment zones.',
    choices: [
      {
        label: 'Tell her what she wants to hear', sublabel: 'warm, and a bit familiar',
        good: { text: 'You tell her she is the backbone of the party. She has been the backbone of the party under seven leaders and is not visibly moved, but the row behind her claps.', members: [0, 3] },
      },
      {
        label: 'Tell her she might be right not to', sublabel: 'honest, and it could land badly', chance: 0.6,
        good: { text: 'You say that she might well be right, and what you would have to do for her to be wrong. There is a silence, and then she says, "Well, that\'s a start." It is on every bulletin.', members: [5, 9], stat: ['integrity', 2] },
        bad: { text: 'You are trying to be candid and it comes out as gloomy. She nods, folds her programme, and goes to find her coat.', members: [-5, -2] },
      },
      {
        label: 'Ask her what she would do', sublabel: 'and then you have to listen',
        good: { text: 'She tells you. It takes nine minutes, and the chairman gives up trying to stop her at six. You write some of it down. It is easily the best part of the evening and you barely spoke.', members: [2, 4], stat: ['competence', 1] },
      },
    ],
  },
];
