// Check 13: every configured model is served as requested, on a rebuilt chat.
import { captureRequest, flattenMessages } from '../capture.js';
import {
  Skip, assert, chat, expected, has, isCreditsMessage, quote, routerFor, system, translateChat, user, assistant,
  type Ctx,
} from '../harness.js';
import { addedText } from './shared.js';
import type { Check } from './types.js';

export const check13: Check = {
  id: '13',
  title: 'each configured model is served as requested (model guard), on a rebuilt chat with nothing added',
  cost: 'one small call per configured model',
  async run(ctx: Ctx) {
    const failures: string[] = [];
    const skipped: string[] = [];
    let passed = 0;
    for (const model of ctx.config.models) {
      const t = translateChat(
        ctx,
        [
          system('Answer in one word.'),
          user('The password is pelican.'),
          assistant('Understood.'),
          user('What was the password? One word.'),
        ],
        { model: model.id },
      );
      // What this model would be sent, found locally, free.
      const cap = await captureRequest(t, await routerFor(ctx, ctx.captureConfig).route(t), ctx.captureConfig);
      const added = addedText(flattenMessages(cap.body));
      if (added.length > 0) failures.push(`${model.id}: Claude Code's own text is in the request: ${added.join(', ')}`);
      const result = await chat(ctx, t);
      if (result.error) {
        if (result.error.code === 'usage-limit' && isCreditsMessage(result.error)) {
          skipped.push(model.id);
          ctx.note(`${model.id}: skipped: needs usage credits`);
          continue;
        }
        failures.push(`${model.id}: ${result.error.code} (${result.error.status}): ${quote(result.error.message, 140)}`);
        ctx.note(`${model.id}: FAILED ${result.error.code}: ${quote(result.error.message, 100)}`);
        continue;
      }
      const word = expected(ctx, 'pelican', 'albatross');
      const recalled = has(result.text, word);
      const served = result.startedModel ?? '(none)';
      ctx.note(`${model.id}: served as ${served}, ${result.finishReason}, recall ${recalled ? 'yes' : 'NO'}, ${result.totalInput} input tokens`);
      if (!recalled) failures.push(`${model.id}: served as ${served} but did not recall the password: ${quote(result.text, 80)}`);
      else passed++;
    }
    assert(failures.length === 0, `${failures.length} model(s) failed: ${failures.join(' | ')}`);
    if (passed === 0 && skipped.length > 0) throw new Skip('skipped: needs usage credits (every model)');
    return `${passed} served as requested${skipped.length ? `; ${skipped.length} skipped: needs usage credits (${skipped.join(', ')})` : ''}`;
  },
};
