export const MODES = {
  single: { name: 'Single Sir', line: 'Every trick counts the moment you win it. First team to seven.' },
  double: { name: 'Double Sir', line: 'Tricks pile up in the middle until one player wins two in a row.' },
  hidden: { name: 'Hidden Trump', line: 'The trump lies face down until someone runs out of a suit and asks.' },
};

/** label, help, options and the condition under which a setting applies. */
const open = (s) => s.format === 'open'; // ADDED
export const SETTINGS = [
  { key: 'format', label: 'Match', help: 'Four rounds: everyone calls trump once and the team with more rounds wins. A 2–2 draw goes to a tie-break with a random trump. Open-ended: the traditional game, counting courts or points.', options: [['four', 'Four rounds'], ['open', 'Open-ended']] }, // ADDED
  { key: 'hiddenPiles', label: 'Counting tricks', when: (s) => s.mode === 'hidden', help: 'Hidden Rung adds Double Sir piles, which can only be collected after the trump is shown.', options: [['single', 'Every trick counts'], ['double', 'Piles (Hidden Rung)']] },
  { key: 'bavney', label: 'Play for a bavney', when: (s) => s.mode === 'single' || (s.mode === 'hidden' && s.hiddenPiles === 'single'), help: 'After winning the first seven, play on for all thirteen. In an open-ended match that counts as 52 courts. If the attempt fails, the court still stands.', options: [[false, 'Off'], [true, 'On']] },
  { key: 'noFirstTwo', label: 'Collect on tricks 1 and 2', when: (s) => s.mode === 'double', help: 'Some tables do not let the first two tricks be collected on their own.', options: [[false, 'Allowed'], [true, 'Not allowed']] },
  { key: 'noLate', label: 'Collect on tricks 11 and 12', when: (s) => s.mode === 'double', help: 'Blocking this makes it harder to escape a court late in the round.', options: [[false, 'Allowed'], [true, 'Not allowed']] },
  { key: 'noAces', label: 'Collect with two aces', when: (s) => s.mode === 'double', help: 'Some tables do not let a pile be collected when both winning cards were aces.', options: [[false, 'Allowed'], [true, 'Not allowed']] },
  { key: 'goonCourts', label: 'Goon court', when: (s) => open(s) && s.scoring === 'courts' && (s.mode === 'double' || (s.mode === 'hidden' && s.hiddenPiles === 'double')), help: 'All thirteen tricks won by the side that did not choose trump.', options: [[3, '3 courts'], [10, '10 courts']] },
  { key: 'scoring', label: 'Scoring', when: open, help: 'Points: 1 for a win or 3 for a court by the calling side, 2 or 4 by their opponents.', options: [['courts', 'Courts'], ['points', 'Points']] },
  { key: 'target', label: 'Match ends at', when: open, help: 'Courts or points, depending on the scoring.', options: [[0, 'No limit'], [1, '1'], [3, '3'], [5, '5'], [10, '10'], [15, '15'], [20, '20']] },
  { key: 'streakCourt', label: 'Seven round wins in a row', when: (s) => open(s) && s.scoring === 'courts', options: [[true, 'Count as a court'], [false, 'No bonus']] },
  { key: 'direction', label: 'Direction of play', options: [['anticlockwise', 'Anticlockwise'], ['clockwise', 'Clockwise']] },
  { key: 'turnTimer', label: 'Turn timer', help: 'When time runs out, a card is played for you.', options: [[0, 'Off'], [15, '15 s'], [30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s']] },
  { key: 'botTakeover', label: 'Bot covers lost connections', help: 'The player takes over again as soon as they return.', options: [[true, 'On'], [false, 'Wait for them']] },
  { key: 'calls', label: 'Voice and video call', help: 'Traditionally partners may not talk during a round, so some tables switch this off.', options: [[true, 'Allowed'], [false, 'Off']] },
  { key: 'music', label: 'Who controls the music', help: 'Songs play through YouTube for everyone who chooses to listen.', options: [['players', 'All players'], ['host', 'Host only'], ['off', 'Music off']] },
  { key: 'spectators', label: 'Spectators', options: [[true, 'Allowed'], [false, 'Not allowed']] },
  { key: 'spectatorCards', label: 'Spectators see cards', when: (s) => s.spectators, help: 'Each spectator can follow one player and see that player’s cards, choosing again between rounds. Switch it off for serious games: a spectator could tell someone what they saw.', options: [[true, 'Allowed'], [false, 'Off']] }, // ADDED
];

/** ADDED: a player's own choice of who may follow their cards. Saved on their device and used in every room. */
export const FOLLOW_OPTIONS = [['open', 'Anyone'], ['ask', 'Ask me first'], ['hidden', 'No one']];

export function Rules() {
  return (
    <div className="rules">
      <section>
        <h3>The basics</h3>
        <ol>
          <li>Two teams of two. Partners sit opposite each other.</li>
          {/* CHANGED: new dealing rule */}
          <li>The trump caller, next to the dealer, gets five cards. Nobody else has cards yet. The caller picks trump from those five.</li>
          <li>Then the rest of the deck is dealt one card at a time, in the direction of play, starting with the caller, until everyone has 13. The caller leads.</li>
          {/* ADDED: opening a random trump */}
          <li>Instead of calling a suit, the caller may <b>open a random trump</b>. The other three get five cards each, then the caller gets three cards that nobody has seen. They pick one, and its suit is trump for everyone to see. The caller keeps all three, and the rest of the deck is dealt.</li>
          <li>Follow the suit that was led if you can. If you cannot, play any card, trump included.</li>
          <li>The highest trump wins the trick, or the highest card of the led suit if nobody trumped. Ace is high.</li>
          <li>The winner leads the next trick. Seven of the thirteen tricks win the round.</li>
        </ol>
      </section>
      <section>
        <h3>Single Sir</h3>
        <p>Each trick counts straight away, and the round stops at seven. Win the first seven tricks in a row and it is a <b>court</b>.</p>
      </section>
      <section>
        <h3>Double Sir</h3>
        <p>Won tricks stay in a pile in the middle. Win two in a row <b>yourself</b> (your partner’s wins do not combine with yours) and your team takes the whole pile. The next pile starts from zero. Whoever wins trick thirteen takes what is left. A court needs all thirteen tricks.</p>
      </section>
      <section>
        <h3>Hidden Trump</h3>
        <p>The caller places one of their five cards face down, and its suit is trump. It counts as one of their 13. Until it is shown there is no trump. If you cannot follow suit you may ask to see it, and then you must play a trump if you have one. The caller may also show it when out of the led suit or when leading. Cards of that suit played earlier do not count as trumps. If the caller opens a random trump instead, it is face up for the whole round.</p>
      </section>
      <section>
        {/* ADDED: the four-round match */}
        <h3>Winning the match</h3>
        <p>A match is four rounds. The host calls trump in the first one. The deal moves on one place every round, so each player calls trump once. The team that wins more of the four rounds wins the match.</p>
        <p>If it is two rounds each, one <b>tie-break</b> round decides it. Nobody calls: the trump is drawn at random, all the cards are dealt, and the next player in the direction of play leads.</p>
      </section>
      <section>
        <h3>Open-ended matches</h3>
        <p>The host can choose the traditional game instead, where courts or points are counted. Seven round wins in a row also make a court. If the dealer’s side wins, the deal moves on to the next player. If the caller’s side wins, the same dealer deals again, or the dealer’s partner after a court.</p>
      </section>
    </div>
  );
}
