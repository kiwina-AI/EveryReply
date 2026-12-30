// Every property test of one run shares one seed, printed by the runner, so a
// verdict can be reproduced: FC_SEED=<seed> npm test runs the same cases again.
import fc from 'fast-check';

const seed = Number(process.env.FC_SEED);
if (Number.isSafeInteger(seed)) fc.configureGlobal({ seed });
