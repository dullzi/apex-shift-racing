// Regression guard for the start-line false "Cekpoin terlewat" bug and the GAME-49 finish rescue.
import { RaceState } from '../src/core/raceState';

const DT = 1 / 60;
const CP = 12;

const fails: string[] = [];
const check = (name: string, ok: boolean, detail: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
  if (!ok) fails.push(`${name}: ${detail}`);
};

function makeRacing(totalLaps = 2): RaceState {
  const race = new RaceState({ totalLaps, checkpointCount: CP });
  for (let i = 0; i < 200; i++) race.fixedUpdate(DT, null);
  return race;
}

// 1. Start -> gas: grid sits before the start line, so the first crossing of gate 0 must be ignored.
{
  const race = makeRacing();
  check('start: phase racing', race.phase === 'racing', `phase=${race.phase}`);
  const first = race.passCheckpoint(0, 14);
  const reset = race.shouldResetForMissedGate();
  const finish = race.finishAtLine();
  check(
    'start crossing finish is ignored (no reset, no finish)',
    !first && !reset && !finish && race.lap === 1 && race.nextCheckpoint === 1 && race.lapTimes.length === 0,
    `accepted=${first} reset=${reset} finish=${finish} lap=${race.lap} next=${race.nextCheckpoint}`,
  );
  // Re-crossing the line repeatedly before taking gate 1 still must not reset or finish.
  let anyReset = false;
  let anyFinish = false;
  for (let i = 0; i < 5; i++) {
    race.passCheckpoint(0, 14);
    anyReset ||= race.shouldResetForMissedGate();
    anyFinish ||= race.finishAtLine();
  }
  check('start: repeated line crossings never rescue/reset', !anyReset && !anyFinish && race.lap === 1, `reset=${anyReset} finish=${anyFinish} lap=${race.lap}`);
}

// 1b. One-lap race: crossing the start line on launch must not finish the race via finishAtLine.
{
  const race = makeRacing(1);
  race.passCheckpoint(0, 14);
  const finish = race.finishAtLine();
  check('1-lap start: finishAtLine rejected at launch', !finish && race.phase === 'racing' && race.lap === 1, `finish=${finish} phase=${race.phase}`);
}

// 2. Restart repeatedly: reset() clears lap gate progress so the next launch behaves like a fresh start.
{
  const race = makeRacing();
  for (let i = 1; i < CP; i++) race.passCheckpoint(i, 20);
  race.passCheckpoint(0, 14);
  let ok = true;
  for (let r = 0; r < 4; r++) {
    race.reset();
    for (let i = 0; i < 200; i++) race.fixedUpdate(DT, null);
    const accepted = race.passCheckpoint(0, 14);
    const reset = race.shouldResetForMissedGate();
    const finish = race.finishAtLine();
    ok &&= race.phase === 'racing' && !accepted && !reset && !finish && race.lap === 1 && race.lapGatesPassed === 0;
  }
  check('restart x4: launch crossing never resets', ok, `lap=${race.lap} gates=${race.lapGatesPassed}`);
}

// 3. Full lap: gates 1..N-1 then finish counts the lap and resets per-lap gate progress.
{
  const race = makeRacing(2);
  let ok = true;
  for (let i = 1; i < CP; i++) ok &&= race.passCheckpoint(i, 20);
  const finish = race.passCheckpoint(0, 14);
  check('full lap 1 counts', ok && finish && race.lap === 2 && race.lapTimes.length === 1 && race.nextCheckpoint === 1, `ok=${ok} finish=${finish} lap=${race.lap} times=${race.lapTimes.length}`);
  check('lap 2 start: no missed-gate rescue', !race.shouldResetForMissedGate(), `gates=${race.lapGatesPassed}`);
  check('lap 2 start: finishAtLine rejected', !race.finishAtLine(), `phase=${race.phase}`);
}

// 4. GAME-49: last gate missed on the final lap still finishes at the finish line.
{
  const race = makeRacing(2);
  for (let lap = 0; lap < 1; lap++) {
    for (let i = 1; i < CP; i++) race.passCheckpoint(i, 20);
    race.passCheckpoint(0, 14);
  }
  for (let i = 1; i < CP - 1; i++) race.passCheckpoint(i, 20);
  const accepted = race.passCheckpoint(0, 14);
  const rescued = !accepted && race.finishAtLine();
  check('GAME-49: last gate missed on final lap still finishes', !accepted && rescued && race.finished && race.lapTimes.length === 2, `accepted=${accepted} rescued=${rescued} phase=${race.phase}`);
}

// 5. Mid-lap missed gate after passing at least one gate still triggers the reset rescue.
{
  const race = makeRacing(2);
  race.passCheckpoint(1, 20);
  race.passCheckpoint(2, 20);
  const accepted = race.passCheckpoint(0, 14);
  const reset = !accepted && race.shouldResetForMissedGate();
  check('mid-lap missed gate triggers reset rescue', !accepted && reset && !race.finished, `accepted=${accepted} reset=${reset}`);
}

if (fails.length) throw new Error(`${fails.length} checkpoint check(s) failed\n${fails.join('\n')}`);
console.log('OK: start/restart/full-lap/GAME-49 checkpoint logic');
