# Rules as implemented

Court Piece varies by region. The baseline here is [Pagat's description of Court Piece and Double Sir](https://www.pagat.com/whist/rang.html), checked against [Wikipedia](https://en.wikipedia.org/wiki/Court_piece). Where those list a variation, it is a room setting.

## All modes

- 52 cards, no jokers, ace high. Seats 1 and 3 play seats 2 and 4.
- The first dealer is random. The next player in the direction of play is the **trump caller**.
<!-- CHANGED: new dealing rule -->
- **Dealing:** the dealer gives the trump caller five cards, one at a time. Nobody else has cards yet. The caller picks trump from those five.
- After trump is chosen, the rest of the deck is dealt one card at a time round the table in the direction of play, starting with the caller and skipping anyone who already has 13. Everyone ends with 13. In Hidden Trump the caller's face-down card counts as one of their 13. The caller leads.
- The deal is animated on every screen in the real order. Nobody can act until it has finished (about 2–3 seconds for the big deal; `DEAL_CARD_MS` and `DEAL_FLIGHT_MS` set the pace). Before each round's first five the deck is shuffled for `DEAL_SHUFFLE_MS` (0.7 s). <!-- CHANGED: + shuffle -->
- Follow suit if you can; otherwise any card may be played. Highest trump wins, or highest of the led suit.
- Seven of the thirteen tricks win the round.

## Winning the match <!-- ADDED: four-round matches -->

**Four rounds** (default, this club's house rule):

- The deal moves one place in the direction of play after every round, whoever won. The player next to the dealer calls trump, so over four rounds each player calls exactly once.
- All four rounds are played. The team that won more of them wins the match. The score shows rounds won; courts are still announced and counted in the statistics, but a court is one round like any other.
- If it is 2–2, one **tie-break** round decides the match. Nobody calls. The server draws the trump suit at random and shows it to everyone, all 52 cards are dealt one at a time, and the next player in the direction of play leads. In Hidden Trump the tie-break is played with the trump open, because there is no caller to hide it.

**Open-ended** (room setting, the traditional game):

- Courts or points are counted until the target is reached, or for as long as you like.
- **Next dealer:** the next player if the dealer's side won; the same dealer if the caller's side won; the dealer's partner if the caller's side made a court.

| Setting | Default | Other values |
| --- | --- | --- |
| Direction of play | Anticlockwise | Clockwise |
| Match <!-- ADDED --> | Four rounds | Open-ended |
| Scoring (open-ended) | Courts | Points: 1 win / 3 court for the caller's side, 2 / 4 for their opponents |
| Match ends at (open-ended) | No limit | 1, 3, 5, 10, 15 or 20 |
| Seven round wins in a row (open-ended) | Counts as a court | No bonus |
| Redeal when the caller's five cards are all below a Jack (the caller gets a fresh five) | Allowed | Not allowed |

## Single Sir

Each trick counts immediately and the round stops at seven. Winning the first seven tricks is a **court**. With *Play for a bavney* on, play continues after a 7–0 start; all thirteen tricks count as 52 courts in an open-ended match.

## Double Sir

- Won tricks stay in a central pile. One **player** (not partnership) must win two tricks in a row to collect it for their team.
- Collecting starts a fresh pile: two new consecutive wins are needed.
- The winner of trick 13 takes whatever is left.
- A court needs all thirteen tricks. A court by the side that did not call trump (a *goon court*) counts as 3, or 10 by setting, in an open-ended match.
- Optional limits: no collecting on tricks 1–2, none on tricks 11–12, none when both winning cards were aces.

## Hidden Trump

- The caller places one of their five cards face down (it counts as one of their 13). Until it is shown there is no trump.
- A player who cannot follow suit may ask for it to be shown, and must then play a trump if they have one. The caller may show it when unable to follow suit, or when leading, under the same obligation.
- The card returns to the caller's hand. Cards of that suit played **before** the reveal have no trump power, unless that suit was led.
- If it is still hidden at trick 13, the caller shows and plays it.
- *Counting tricks: Piles (Hidden Rung)* adds Double Sir piles. Collecting is only possible on tricks 3–11, the previous winning card must have been played after the reveal, and the caller's off-suit discards stay face down until then.

## Decisions made where the sources are silent

- A failed bavney attempt ends when the opponents take a trick, and the court already earned still counts.
- A goon court in Single Sir counts as one court.
- In pile games the round ends once a team holds seven tricks and the other holds at least one. If the other side has none, play goes on because a court is still possible.
- A court made by seven straight round wins moves the deal in the same way as any other court.
- Points scoring does not use the seven-in-a-row bonus.
- A match target is an addition for online play; traditionally people play for an agreed time.
- Penalties for failing to follow suit are not needed, because the server refuses the card.
- Dealing only the caller's five first, then the rest one by one, is this club's house rule. <!-- ADDED -->
