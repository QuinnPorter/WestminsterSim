import { useMemo, useState } from 'react';
import { ArenaId, DepartmentId, GameState, OfficeId, PartyId } from '../types/game';
import type { RoleSide } from '../engine/career';
import { MAX_CAREERS, useGameStore } from '../store/gameStore';
import { useUiStore } from '../store/uiStore';
import { Avatar } from '../avatar/Avatar';
import { PARTIES, counterpartParty, partyNameIn, playablePartiesFor } from '../data/parties';
import { mayoraltyName } from '../data/mayoralties';
import { mayorSpans, playerMayoralty } from '../engine/mayor';
import { isOutsideLeader } from '../engine/outsideLeader';
import { pairSpans } from '../engine/historySpans';
import { REGIONS } from '../data/regions';
import { CHAMBERS, chamberAt, houseHeading } from '../data/chambers';
import { canJump, homeNation, jumpPartyOptions, jumpTargets, JUMP_MIN_PROFILE } from '../engine/arena';
import { arenaPolledParties } from '../engine/polling';
import { BACKGROUNDS } from '../data/backgrounds';
import { caucusBlocker, caucusSize, playerWing } from '../engine/wings';
import { WING_PHRASE } from '../components/WingPicker';
import { CAUSES_BY_ID } from '../data/causes';
import { committeeChairTitle } from '../data/committees';
import { STAT_LABELS } from '../engine/effects';
import {
  playerOfficeLabel, playerOfficeTitle, playerStatusTitle, playerIsLeader, playerInGovernment, playerTier,
} from '../engine/career';
import { relationshipName, getRelationship } from '../engine/relationships';
import { formatMonthYear, yearsBetween } from '../engine/clock';

export interface OfficeSpan {
  officeId: OfficeId;
  start: number;
  end: number | null;
  becamePM: boolean;
  roleSide?: RoleSide;
  partyId?: PartyId;
  label?: string;
  /** the chamber the role was held in; absent on pre-v10 entries = Westminster */
  arena?: ArenaId;
}

/** chronological portfolio history, derived from roleChange entries (newest first) */
export function buildOfficeSpans(history: GameState['history']): OfficeSpan[] {
  const spans: OfficeSpan[] = [];
  let current: OfficeSpan | null = null;
  for (const entry of history) {
    if (entry.kind !== 'roleChange') continue;
    // a 'continued' move into the IDENTICAL role just extends the open span — e.g. a
    // Speaker re-elected each parliament shows as one continuous entry, not one per term
    if (
      current && entry.how === 'continued' && entry.officeId === current.officeId &&
      (entry.label ?? null) === (current.label ?? null) &&
      (entry.roleSide ?? null) === (current.roleSide ?? null) &&
      (entry.partyId ?? null) === (current.partyId ?? null)
    ) {
      continue;
    }
    if (current) {
      current.end = entry.date;
      if (current.end !== current.start) spans.push(current);
      current = null;
    }
    if (entry.officeId) {
      current = {
        officeId: entry.officeId,
        start: entry.date,
        end: null,
        becamePM: entry.how === 'becamePM',
        roleSide: entry.roleSide,
        partyId: entry.partyId,
        label: entry.label,
        arena: entry.arena,
      };
    }
  }
  if (current) spans.push(current);
  return spans.reverse(); // newest first
}

export interface DeputySpan { title: 'dpm' | 'firstSec' | 'dfm'; label?: string; brief?: string; start: number; end: number | null; }

/** the concurrent government-overlay spans (Deputy PM / First Secretary, or a junior
 *  coalition leader's department brief), paired from the deputyOverlay start/end history
 *  entries (an open span runs to "now") */
export function buildDeputySpans(history: GameState['history']): DeputySpan[] {
  return pairSpans(history, 'deputyOverlay', (e) => ({ title: e.title ?? 'dpm', label: e.label, brief: e.brief }));
}

export interface CommitteeSpan { dept: DepartmentId; arena?: ArenaId; start: number; end: number | null; }

/** the concurrent select-committee chairmanship spans (a backbench overlay),
 *  paired from the committeeTenure start/end history entries */
export function buildCommitteeSpans(history: GameState['history']): CommitteeSpan[] {
  return pairSpans(history, 'committeeTenure', (e) => ({ dept: e.dept, arena: e.arena }));
}

export interface TimelineRow { title: string; start: number; end: number | null; }

/** office spans + concurrent deputy-overlay and committee-chair spans, newest-first.
 *  Works on any history slice (the live career, or a saved mentor's `career`), with
 *  `end` closing any still-open span (the final/retirement day, or null for "present"). */
export function timelineRowsFromHistory(
  game: GameState, history: GameState['history'], end: number | null
): TimelineRow[] {
  const close = (e: number | null) => (e === null ? end : e);
  const office: TimelineRow[] = buildOfficeSpans(history).map((s) => ({
    title: spanTitle(game, s), start: s.start, end: close(s.end),
  }));
  const deputy: TimelineRow[] = buildDeputySpans(history).flatMap((d) => [
    {
      title: d.label ?? (d.title === 'firstSec' ? 'First Secretary of State' : ((game.arena ?? 'uk') === 'uk' ? 'Deputy Prime Minister' : 'Deputy First Minister')),
      start: d.start, end: close(d.end),
    },
    // the department a coalition Deputy PM runs alongside, over the same dates
    ...(d.brief ? [{ title: d.brief, start: d.start, end: close(d.end) }] : []),
  ]);
  const committee: TimelineRow[] = buildCommitteeSpans(history).map((c) => ({
    title: committeeChairTitle(c.dept, c.arena), start: c.start, end: close(c.end),
  }));
  const equalities: TimelineRow[] = pairSpans(history, 'equalitiesBrief', (e) => ({ label: e.label })).map((s) => ({
    title: s.label ?? 'Minister for Women and Equalities', start: s.start, end: close(s.end),
  }));
  const caucus: TimelineRow[] = pairSpans(history, 'caucusTenure', (e) => ({ name: e.name })).map((s) => ({
    title: `Chair, ${s.name}`, start: s.start, end: close(s.end),
  }));
  const mayoral: TimelineRow[] = mayorSpans(history).map((m) => ({
    title: m.label, start: m.start, end: close(m.end),
  }));
  return [...office, ...deputy, ...committee, ...equalities, ...caucus, ...mayoral].sort((a, b) => b.start - a.start);
}

/** the live career timeline. Once the career is over, an office still "open" ended
 *  on the final day — so the timeline (and shared rundown) reads as a closed range. */
export function timelineRows(game: GameState): TimelineRow[] {
  return timelineRowsFromHistory(game, game.history, game.gameOver ? game.day : null);
}

export function spanTitle(game: GameState, span: OfficeSpan): string {
  const arena = span.arena ?? 'uk';
  // "becamePM" is the ledger's word for taking over the government; in a devolved
  // chamber that office is First Minister
  if (span.becamePM) {
    return arena === 'uk' ? 'Prime Minister' : `First Minister of ${CHAMBERS[arena].place}`;
  }
  if (span.label) return span.label; // composite roles (e.g. junior coalition partner)
  return playerOfficeLabel(game, span.officeId, span.start, {
    roleSide: span.roleSide, partyId: span.partyId, arena: span.arena,
  });
}

export function ProfileScreen({ game }: { game: GameState }) {
  const retire = useGameStore((s) => s.retire);
  const crossFloor = useGameStore((s) => s.crossFloor);
  const resignOffice = useGameStore((s) => s.resignOffice);
  const callForPmResignation = useGameStore((s) => s.callForPmResignation);
  const callForLeaderResignation = useGameStore((s) => s.callForLeaderResignation);
  const slots = useGameStore((s) => s.slots);
  const activeId = useGameStore((s) => s.activeId);
  const saveCopy = useGameStore((s) => s.saveCopy);
  const saveStatus = useGameStore((s) => s.saveStatus);
  const requestConfirm = useUiStore((s) => s.requestConfirm);
  const setAgendaEditorOpen = useUiStore((s) => s.setAgendaEditorOpen);
  const setCaucusOpen = useUiStore((s) => s.setCaucusOpen);
  const leaveCaucus = useGameStore((s) => s.leaveCaucus);
  const setMentorHistoryOpen = useUiStore((s) => s.setMentorHistoryOpen);
  const jumpChamber = useGameStore((s) => s.jumpChamber);
  const [pickingParty, setPickingParty] = useState(false);
  const [jumpTarget, setJumpTarget] = useState<ArenaId | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState(false);

  const player = game.player;
  const wing = playerWing(game);
  const caucusBar = caucusBlocker(game);
  const seat = game.seatMap.find((s) => s.id === player.seatId);
  const party = PARTIES[player.partyId];
  const arena = game.arena ?? 'uk';
  const chamber = chamberAt(arena, game.day);
  const listSeat = seat?.kind === 'list';
  const rows = useMemo(() => timelineRows(game), [game]);

  const playerShare = seat?.shares[player.partyId] ?? 0;
  const runnerUp = seat
    ? Math.max(
        0,
        ...Object.entries(seat.shares)
          .filter(([p]) => p !== player.partyId)
          .map(([, v]) => v ?? 0)
      )
    : 0;
  const margin = (playerShare - runnerUp) * 100;
  const marginality = margin > 20 ? 'Safe' : margin > 8 ? 'Comfortable' : 'Marginal';
  const years = Math.floor(yearsBetween(player.enteredParliament, game.day));

  // defection targets: any party on THIS chamber's ballot that contests the
  // player's region, plus sitting as an Independent (defection only — never a
  // start option, and it ends any chance of climbing the ministerial ladder).
  // Floor-crossing stays within the chamber; moving to Westminster is the jump.
  const switchableParties: PartyId[] = [
    ...(arena === 'uk' ? playablePartiesFor(game.startEra) : arenaPolledParties(game)),
    'ind' as PartyId,
  ].filter(
    (p) => p !== player.partyId
      && (p === 'ind' || PARTIES[p].contestsRegions.includes(player.region))
  );

  return (
    <div className="screen">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
        <Avatar config={player.avatar} size={84} partyColour={party.colour} />
        <div>
          <h2 style={{ fontSize: 'var(--fs-lg)' }}>{player.name}</h2>
          <p style={{ fontSize: 'var(--fs-sm)', color: 'var(--muted)', fontWeight: 600 }}>
            {partyNameIn(party.id, arena)} · {player.age} years old
          </p>
          <p style={{ fontSize: 'var(--fs-sm)', fontWeight: 700, color: 'var(--party)' }}>
            {playerStatusTitle(game)}
          </p>
        </div>
      </div>

      {seat && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: 'var(--fs-sm)', marginBottom: 6 }}>
            {player.hasSeat ? `${chamber.member} for` : 'Candidate for'} {seat.name}
            {player.mayorCandidacy ? ` · candidate for ${mayoraltyName(playerMayoralty(game))}` : ''}
          </h3>
          <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
            {REGIONS[seat.region].name}
            {listSeat
              ? ` · a list seat: your party took ${(playerShare * 100).toFixed(0)}% of the regional vote here`
              : ` · ${marginality} seat${margin > 0 ? ` (margin ${margin.toFixed(1)}%)` : ''}`}
            {' · '}{years}{' '}
            {years === 1 ? 'year' : 'years'} in public life
          </p>
          {player.flags.defected === 1 && (
            <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--danger)', fontWeight: 700, marginTop: 6 }}>
              ⚠ Recently crossed the floor — the voters will have their say at the next election.
            </p>
          )}
        </div>
      )}

      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontSize: 'var(--fs-sm)' }}>Your Agenda</h3>
          <button
            onClick={() => setAgendaEditorOpen(true)}
            style={{
              background: 'none', border: 'none', padding: '6px 0',
              color: 'var(--party)', fontWeight: 700, fontSize: 'var(--fs-xs)', cursor: 'pointer',
            }}
          >
            Change ›
          </button>
        </div>
        {(player.causes ?? []).length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {player.causes.map((c) => (
              <span key={c} style={{
                fontSize: 'var(--fs-xs)', fontWeight: 700, padding: '4px 10px',
                borderRadius: 999, background: 'var(--surface-2)',
              }}>
                {CAUSES_BY_ID[c]?.label ?? c}
              </span>
            ))}
          </div>
        ) : (
          <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
            No causes chosen — pick what you stand for.
          </p>
        )}
        {wing && (
          <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', fontWeight: 600, marginTop: 8 }}>
            {WING_PHRASE[wing]}
          </p>
        )}
        {(player.caucus || caucusBar !== 'hidden') && !game.gameOver && (
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
            marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--line)', fontSize: 'var(--fs-xs)',
          }}>
            {player.caucus ? (
              <>
                <span>
                  <strong>Chair, {player.caucus.name}</strong>
                  <span style={{ color: 'var(--muted)' }}> · {caucusSize(game)} members</span>
                </span>
                <button
                  onClick={() => requestConfirm({
                    title: `Leave the ${player.caucus!.name}?`,
                    message: 'You stand down as chair. It will be two years before you can lead a caucus again.',
                    confirmLabel: 'Stand down',
                    danger: true,
                    onConfirm: leaveCaucus,
                  })}
                  style={{
                    background: 'none', border: 'none', padding: '6px 0', flexShrink: 0,
                    color: 'var(--muted)', fontWeight: 700, fontSize: 'var(--fs-xs)', cursor: 'pointer',
                  }}
                >
                  Stand down ›
                </button>
              </>
            ) : caucusBar ? (
              <span style={{ color: 'var(--muted)' }}>Found a caucus: {caucusBar.charAt(0).toLowerCase() + caucusBar.slice(1)}</span>
            ) : (
              <button
                onClick={() => setCaucusOpen(true)}
                style={{
                  background: 'none', border: 'none', padding: '6px 0',
                  color: 'var(--party)', fontWeight: 700, fontSize: 'var(--fs-xs)', cursor: 'pointer',
                }}
              >
                Found a caucus ›
              </button>
            )}
          </div>
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
          <h3 style={{ fontSize: 'var(--fs-sm)', margin: 0 }}>Career</h3>
          {(game.mentors?.length ?? 0) > 0 && (
            <button
              onClick={() => setMentorHistoryOpen(true)}
              style={{
                background: 'none', border: 'none', padding: 0,
                color: 'var(--party)', fontWeight: 700, fontSize: 'var(--fs-xs)', cursor: 'pointer',
              }}
            >
              Mentors ›
            </button>
          )}
        </div>
        {rows.length === 0 ? (
          <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
            Backbencher so far — every great career starts somewhere near the back.
          </p>
        ) : (
          rows.map((row, i) => (
            <div
              key={i}
              style={{
                display: 'flex', justifyContent: 'space-between', gap: 10,
                padding: '6px 0',
                borderBottom: i < rows.length - 1 ? '1px solid var(--line)' : 'none',
                fontSize: 'var(--fs-xs)',
              }}
            >
              <span style={{ fontWeight: 700 }}>{row.title}</span>
              <span style={{ color: 'var(--muted)', flexShrink: 0 }}>
                {formatMonthYear(row.start)} – {row.end ? formatMonthYear(row.end) : 'now'}
              </span>
            </div>
          ))
        )}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ fontSize: 'var(--fs-sm)', marginBottom: 10 }}>Reputation</h3>
        {Object.entries(player.stats).map(([key, value]) => (
          <div key={key} style={{ marginBottom: 8 }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between',
              fontSize: 'var(--fs-xs)', fontWeight: 700, marginBottom: 3,
            }}>
              <span>{STAT_LABELS[key]}</span>
              <span>{Math.round(value)}</span>
            </div>
            <div style={{ height: 7, background: 'var(--surface-2)', borderRadius: 4 }}>
              <div style={{
                width: `${value}%`, height: '100%',
                background: 'var(--party)', borderRadius: 4,
                transition: 'width 0.4s ease',
              }} />
            </div>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginBottom: 12 }}>
        <h3 style={{ fontSize: 'var(--fs-sm)', marginBottom: 6 }}>Background</h3>
        <p style={{ fontSize: 'var(--fs-sm)', fontWeight: 700 }}>
          {BACKGROUNDS[player.background].name}
        </p>
        <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginTop: 2 }}>
          {BACKGROUNDS[player.background].blurb}
        </p>
        {player.rebellionCount > 0 && (
          <p style={{ fontSize: 'var(--fs-xs)', marginTop: 8, fontWeight: 600 }}>
            🔥 Rebellions this parliament: {player.rebellionCount}
          </p>
        )}
      </div>

      {/* ---- moving chambers ---- */}
      {player.hasSeat && !game.gameOver && jumpTargets(game).length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: 'var(--fs-sm)', marginBottom: 6 }}>
            {arena === 'uk'
              ? houseHeading(jumpTargets(game)[0])
              : 'Westminster'}
          </h3>
          {!canJump(game) ? (
            <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
              {player.stats.profile < JUMP_MIN_PROFILE
                ? `Nobody is recruiting an unknown. Build a public profile of ${JUMP_MIN_PROFILE} and the other parliament may come calling.`
                : player.flags._isSpeaker
                  ? 'The Chair does not stand for another parliament.'
                  : 'You have moved chambers too recently — carpetbagging has a smell.'}
            </p>
          ) : jumpTarget === null ? (
            <>
              <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginBottom: 10 }}>
                Resign your seat and stand for the other parliament. Everything you are
                travels with you — your record, your name, your ability, and the
                reputation that keeps re-electing you. Your standing with a group you
                have never sat in does not.
              </p>
              {homeNation(game) === null && arena === 'uk' && (
                <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginBottom: 10 }}>
                  Your constituency decides which parliament: you can stand for{' '}
                  {CHAMBERS[jumpTargets(game)[0]].house} and nowhere else. From there
                  you can move back and forth with Westminster as often as you like.
                </p>
              )}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {jumpTargets(game).map((a) => (
                  <button key={a} className="btn" onClick={() => setJumpTarget(a)}>
                    {houseHeading(a)} · {CHAMBERS[a].seat}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginBottom: 10 }}>
                Which party will you sit with at {CHAMBERS[jumpTarget].seat}?
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {jumpPartyOptions(game, jumpTarget).map((p) => {
                  const natural = counterpartParty(player.partyId, jumpTarget) === p;
                  return (
                    <button
                      key={p}
                      className="btn"
                      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                      onClick={() =>
                        requestConfirm({
                          title: `Sit as ${partyNameIn(p, jumpTarget)} at ${CHAMBERS[jumpTarget].seat}?`,
                          message: `You give up your seat and any office you hold. `
                            + `You keep your integrity, your reputation and your ability; `
                            + `your standing in a new group starts near the bottom, and a new `
                            + `seat has no view of you yet.`
                            + (natural ? '' : ' This is not your political family — it will cost you more.'),
                          confirmLabel: 'Make the move',
                          danger: true,
                          onConfirm: () => {
                            jumpChamber(jumpTarget, p);
                            setJumpTarget(null);
                          },
                        })
                      }
                    >
                      <span style={{
                        width: 11, height: 11, borderRadius: '50%',
                        background: PARTIES[p].colour,
                        border: '1px solid rgba(0,0,0,0.12)', flexShrink: 0,
                      }} />
                      {partyNameIn(p, jumpTarget)}
                      {natural && (
                        <span style={{ marginLeft: 'auto', fontSize: 'var(--fs-xs)', color: 'var(--muted)' }}>
                          your party
                        </span>
                      )}
                    </button>
                  );
                })}
                <button
                  className="btn"
                  style={{ textAlign: 'center', color: 'var(--muted)' }}
                  onClick={() => setJumpTarget(null)}
                >
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {!playerIsLeader(game) && player.hasSeat && switchableParties.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <h3 style={{ fontSize: 'var(--fs-sm)', marginBottom: 6 }}>Cross the floor</h3>
          {!pickingParty ? (
            <>
              <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginBottom: 10 }}>
                Defection is forever — you'll lose any job, start at the bottom of a new
                pecking order, and face the voters without your old rosette.
              </p>
              <button
                className="btn"
                style={{ textAlign: 'center' }}
                onClick={() =>
                  requestConfirm({
                    title: 'Cross the floor?',
                    message: 'Crossing the floor costs you your role, your standing, and possibly your seat at the next election.',
                    confirmLabel: 'Choose new party',
                    danger: true,
                    onConfirm: () => setPickingParty(true),
                  })
                }
              >
                Change party…
              </button>
            </>
          ) : (
            <>
              <p style={{ fontSize: 'var(--fs-xs)', color: 'var(--muted)', marginBottom: 10 }}>
                Choose your new colours:
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {switchableParties.map((p) => (
                  <button
                    key={p}
                    className="btn"
                    style={{ display: 'flex', alignItems: 'center', gap: 8 }}
                    onClick={() => {
                      crossFloor(p);
                      setPickingParty(false);
                    }}
                  >
                    <span style={{
                      width: 11, height: 11, borderRadius: '50%',
                      background: PARTIES[p].colour,
                      border: '1px solid rgba(0,0,0,0.12)', flexShrink: 0,
                    }} />
                    {partyNameIn(p, arena)}
                  </button>
                ))}
                <button
                  className="btn"
                  style={{ textAlign: 'center', color: 'var(--muted)' }}
                  onClick={() => setPickingParty(false)}
                >
                  Stay where you are
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {player.officeId && (player.hasSeat || isOutsideLeader(game)) && (
        <button
          className="btn"
          style={{ textAlign: 'center', marginBottom: 8 }}
          onClick={() => {
            const isLeader = playerIsLeader(game);
            requestConfirm({
              title: isLeader ? 'Resign the leadership?' : 'Resign your office?',
              message: isLeader
                ? 'A successor will take over and you will return to the backbenches.'
                : `Step down as ${playerOfficeTitle(game)}? You will stay on as ${chamber.member === 'MSP' || chamber.member === 'MS' || chamber.member === 'AM' ? 'an' : 'an'} ${chamber.member}.`,
              confirmLabel: 'Resign',
              onConfirm: resignOffice,
            });
          }}
        >
          Resign your office
        </button>
      )}

      {playerInGovernment(game) && !playerIsLeader(game) && player.hasSeat
        && game.government.pmId !== 'player' && (
        <button
          className="btn"
          style={{ color: 'var(--danger)', textAlign: 'center', marginBottom: 8 }}
          onClick={() => {
            const frontbench = playerTier(game) >= 1;
            requestConfirm({
              title: frontbench ? `Resign and move against the ${chamber.head}?` : `Call for the ${chamber.head} to go?`,
              message: frontbench
                ? `Resign as ${playerOfficeTitle(game)} and publicly call for the ${chamber.head} to go? It will destroy your relationship with the leadership — but a senior resignation carries real weight.`
                : `Submit a letter of no confidence in the ${chamber.head}? It will anger the whips and the leader, and may or may not move the dial.`,
              confirmLabel: frontbench ? 'Resign and call' : 'Submit letter',
              danger: true,
              onConfirm: callForPmResignation,
            });
          }}
        >
          {playerTier(game) >= 1 ? `Resign and call for the ${arena === 'uk' ? 'PM' : 'FM'} to go` : `Call for the ${arena === 'uk' ? 'PM' : 'FM'} to resign`}
        </button>
      )}

      {!playerInGovernment(game) && !playerIsLeader(game) && player.hasSeat
        && getRelationship(game, 'leader')?.characterId !== 'player' && (
        <button
          className="btn"
          style={{ color: 'var(--danger)', textAlign: 'center', marginBottom: 8 }}
          onClick={() => {
            const frontbench = playerTier(game) >= 1;
            const leaderName = relationshipName(game, 'leader');
            requestConfirm({
              title: frontbench ? 'Resign and move against the leader?' : 'Call for the leader to go?',
              message: frontbench
                ? `Resign as ${playerOfficeTitle(game)} and publicly call for ${leaderName} to go? It will destroy your relationship with the leadership — but a senior resignation carries real weight.`
                : `Submit a letter of no confidence in ${leaderName}? It will anger the whips and the leadership, and may or may not move the dial.`,
              confirmLabel: frontbench ? 'Resign and call' : 'Submit letter',
              danger: true,
              onConfirm: callForLeaderResignation,
            });
          }}
        >
          {playerTier(game) >= 1 ? 'Resign and call for the leader to go' : 'Call for the leader to resign'}
        </button>
      )}

      {saveStatus !== 'unavailable' && (player.hasSeat || player.mayor || isOutsideLeader(game)) && (
        <button
          className="btn"
          style={{ textAlign: 'center', marginBottom: 8 }}
          onClick={() => { setSavedMsg(false); setSaving(true); }}
        >
          Save a copy
        </button>
      )}

      <button
        className="btn"
        style={{ color: 'var(--danger)', textAlign: 'center', marginBottom: 8 }}
        onClick={() =>
          requestConfirm({
            title: 'Retire from politics?',
            message: 'This ends your career for good.',
            confirmLabel: 'Retire',
            danger: true,
            onConfirm: retire,
          })
        }
      >
        Retire from politics
      </button>

      {/* discreet settings access — version / privacy / about */}
      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 4 }}>
        <button
          aria-label="Settings"
          onClick={() => useUiStore.getState().setSettingsOpen(true)}
          style={{
            background: 'none', border: 'none', padding: 8, cursor: 'pointer',
            color: 'var(--muted)', opacity: 0.5, lineHeight: 0,
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
      </div>

      {saving && (
        <SaveModal
          game={game}
          full={slots.length >= MAX_CAREERS}
          others={slots.filter((s) => s.id !== activeId)}
          onSaveNew={(name) => { saveCopy(name); finishSave(); }}
          onOverwrite={(id, name) => { saveCopy(name, id); finishSave(); }}
          onClose={() => setSaving(false)}
        />
      )}
      {savedMsg && (
        <p style={{ textAlign: 'center', color: 'var(--success)', fontWeight: 600, marginTop: 4 }}>
          Copy saved ✓
        </p>
      )}
    </div>
  );

  function finishSave() {
    setSaving(false);
    setSavedMsg(true);
  }
}

function SaveModal({
  game, full, others, onSaveNew, onOverwrite, onClose,
}: {
  game: GameState;
  full: boolean;
  /** the careers a copy may replace: any but the one being played */
  others: { id: string; name: string; legacyLabel: string }[];
  onSaveNew: (name: string) => void;
  onOverwrite: (id: string, name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(`${game.player.name} — ${playerOfficeTitle(game)}`);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h3 className="modal-title">Save a copy</h3>
        <p className="modal-message" style={{ marginBottom: 10 }}>
          Your career saves itself as you play. A copy stays at this moment, so you can come back to it.
        </p>
        <input
          className="nc-input"
          style={{ width: '100%', marginBottom: 14 }}
          value={name}
          maxLength={40}
          onChange={(e) => setName(e.target.value)}
        />
        {full ? (
          <>
            <p className="modal-message" style={{ marginBottom: 10 }}>
              All {MAX_CAREERS} save slots are full — choose one to replace:
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
              {others.map((s) => (
                <button key={s.id} className="btn" style={{ textAlign: 'left' }}
                  onClick={() => onOverwrite(s.id, name)}>
                  <strong>{s.name}</strong>
                  <span style={{ display: 'block', fontSize: 'var(--fs-sm)', color: 'var(--muted)' }}>{s.legacyLabel}</span>
                </button>
              ))}
            </div>
            <button className="btn modal-cancel" style={{ textAlign: 'center' }} onClick={onClose}>Cancel</button>
          </>
        ) : (
          <div className="modal-actions">
            <button className="btn modal-cancel" onClick={onClose}>Cancel</button>
            <button className="btn modal-confirm" onClick={() => onSaveNew(name)}>Save</button>
          </div>
        )}
      </div>
    </div>
  );
}
