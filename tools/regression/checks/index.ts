import { check13 } from './models.js';
import { check1, check14, check2, check23, check3, check4, check5 } from './history.js';
import { check8, check9, check10, makeCheck11 } from './content.js';
import { check12, check15, check16, check6, check7 } from './session.js';
import { check17 } from './first-message.js';
import { check18 } from './output-limit.js';
import { check19 } from './own-label.js';
import { check20, check21, check22, check26, check27 } from './tools.js';
import { check24 } from './cache-split.js';
import { check25 } from './short-history-cache.js';
import type { Check } from './types.js';

/** Checks 1 to 27, in order. */
export function allChecks(options: { recordBaseline: boolean }): Check[] {
  return [
    check1, check2, check3, check4, check5, check6, check7, check8, check9, check10,
    makeCheck11(options), check12, check13, check14, check15, check16, check17, check18, check19,
    check20, check21, check22, check23, check24, check25, check26, check27,
  ];
}
