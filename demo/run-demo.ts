// Step-by-step demo of the Private Course Feedback contract.
// It runs the real compiled contract logic in Midnight's local simulator:
// no wallet, no network, no waiting. Run it with:  npm run demo
import { randomBytes } from 'node:crypto';
import {
  createCircuitContext,
  createConstructorContext,
  dummyContractAddress,
} from '@midnight-ntwrk/compact-runtime';
import { Contract, ledger, pureCircuits } from '../contract/managed/feedback/contract/index.js';
import { witnesses, type FeedbackPrivateState } from '../contract/witnesses.js';

const COIN = '00'.repeat(32);
const short = (u8: Uint8Array) => Buffer.from(u8).toString('hex').slice(0, 12) + '...';
const pause = (ms = 900) => new Promise((r) => setTimeout(r, ms));
const say = (s = '') => console.log(s);
const title = (s: string) => say(`\n=== ${s} ===`);
const reason = (e: unknown) => String((e as Error).message).split('\n')[0].trim();

const secret = () => new Uint8Array(randomBytes(32));
const people: Record<string, Uint8Array> = {
  Organizer: secret(),
  Alice: secret(),
  Bob: secret(),
  Carol: secret(),
  Dave: secret(), // never enrolled
  Mallory: secret(), // will try to steal Alice's membership path
};

const as = (ctx: any, who: string) => ({
  ...ctx,
  currentPrivateState: { secretKey: people[who] } as FeedbackPrivateState,
});
const stars = (ctx: any) => {
  const l = ledger(ctx.currentQueryContext.state);
  return `1 star: ${l.oneStar}   2 stars: ${l.twoStar}   3 stars: ${l.threeStar}   4 stars: ${l.fourStar}   5 stars: ${l.fiveStar}`;
};

async function main() {
  say('PRIVATE COURSE FEEDBACK  -  contract demo (Midnight simulator)');
  say('Honest ratings. One per student. No names.');
  await pause();

  const contract = new Contract<FeedbackPrivateState>(witnesses);

  title('1. The organizer deploys the course');
  const ctor = contract.initialState(
    createConstructorContext({ secretKey: people.Organizer }, COIN),
  );
  let ctx: any = createCircuitContext(dummyContractAddress(), COIN, ctor.currentContractState, {
    secretKey: people.Organizer,
  });
  say(`Only a hash of the organizer's secret goes on the ledger: ${short(ledger(ctx.currentQueryContext.state).organizer)}`);
  await pause();

  title('2. The organizer enrolls three students by their PUBLIC keys');
  const publicKey: Record<string, Uint8Array> = {};
  for (const name of ['Alice', 'Bob', 'Carol']) {
    publicKey[name] = pureCircuits.derivePublicKey(people[name]);
    ctx = contract.impureCircuits.enroll(ctx, publicKey[name]).context;
    say(`  enrolled ${name.padEnd(6)} public key ${short(publicKey[name])}`);
    await pause(500);
  }
  say(`Students in the Merkle tree: ${ledger(ctx.currentQueryContext.state).enrolled.firstFree()}`);
  await pause();

  title('3. Alice reviews with 5 stars');
  ctx = contract.impureCircuits.submitReview(as(ctx, 'Alice'), 5n).context;
  say('  ACCEPTED. Alice proved she is enrolled, without saying who she is.');
  say(`  ${stars(ctx)}`);
  await pause();

  title('4. Alice tries to review a second time');
  try {
    contract.impureCircuits.submitReview(as(ctx, 'Alice'), 1n);
    say('  (unexpected) accepted');
  } catch (e) {
    say(`  REJECTED: ${reason(e)}`);
  }
  await pause();

  title('5. Dave was never enrolled and tries to review');
  try {
    contract.impureCircuits.submitReview(as(ctx, 'Dave'), 5n);
    say('  (unexpected) accepted');
  } catch (e) {
    say(`  REJECTED: ${reason(e)}`);
  }
  await pause();

  title("6. Mallory tries to reuse Alice's membership path");
  const stolen = new Contract<FeedbackPrivateState>({
    ...witnesses,
    findEnrolledPath: ({ privateState, ledger: l }) => [
      privateState,
      l.enrolled.findPathForLeaf(publicKey.Alice)!,
    ],
  });
  try {
    stolen.impureCircuits.submitReview(as(ctx, 'Mallory'), 5n);
    say('  (unexpected) accepted');
  } catch (e) {
    say(`  REJECTED: ${reason(e)}`);
  }
  await pause();

  title('7. Bob and Carol review');
  ctx = contract.impureCircuits.submitReview(as(ctx, 'Bob'), 3n).context;
  say('  Bob   ACCEPTED (3 stars)');
  ctx = contract.impureCircuits.submitReview(as(ctx, 'Carol'), 4n).context;
  say('  Carol ACCEPTED (4 stars)');
  say(`  ${stars(ctx)}`);
  await pause();

  title('8. What an outside observer can see on the ledger');
  const state = ledger(ctx.currentQueryContext.state);
  const nullifiers = [...state.usedNullifiers];
  say(`  Star counters: ${stars(ctx)}`);
  say(`  Used nullifiers (${nullifiers.length}): ${nullifiers.map(short).join('  ')}`);
  const linked = Object.values(publicKey).some((k) => state.usedNullifiers.member(k));
  say(`  Any nullifier equal to an enrolled public key? ${linked ? 'YES (bad)' : 'NO'}`);
  say('  Nothing on the ledger links a review to a student.');
  say('\nDone. The web app in ui/ uses this same compiled contract.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
