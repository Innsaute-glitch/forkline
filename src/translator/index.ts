import type { Config } from '../config.js';
import { ADJUSTMENT, DEFAULT_SYSTEM_HEADER, REJECT_EXEMPT, TOOLS_SYSTEM_HEADER } from '../constants.js';
import { bridgeError } from '../errors.js';
import type { ChatRequest, TranslateResult } from '../types.js';
import { splitMessages } from './messages.js';
import { resolveParams } from './params.js';
import { toolsActive } from './tools.js';

/** Pure: turns an OpenAI chat request into what the router and runner need, or a 400. */
export function translate(request: ChatRequest, config: Config): TranslateResult {
  if (typeof request !== 'object' || request === null || Array.isArray(request)) {
    return { ok: false, error: bridgeError('invalid-request', 'request body must be a JSON object') };
  }

  const split = splitMessages(request.messages, config.firstMessage, toolsActive(request, config));
  if (!split.ok) return split;
  const resolved = resolveParams(request, config);
  if (!resolved.ok) return resolved;

  const folds =
    split.value.history.some((item) => item.role === 'system') &&
    config.models.find((model) => model.claudeModel === resolved.value.claudeModel)?.foldsSystemMessages === true;

  const adjustments = [
    ...new Set([
      ADJUSTMENT.systemHeaderAdded,
      ...(folds ? [ADJUSTMENT.systemPositionChanged] : []),
      // The router replaces this text on every seeded run: a rebuilt chat (D) and, with
      // firstMessage "seeded", a first message (E). Case A, the "plain" first message, keeps it.
      ...(config.firstMessage === 'seeded' || split.value.history.length > 0 ? [ADJUSTMENT.environmentBlockReplaced] : []),
      ...split.value.adjustments,
      ...resolved.value.adjustments,
    ]),
  ].sort();

  if (config.adjustments === 'reject') {
    const rejected = adjustments.filter((name) => !REJECT_EXEMPT.includes(name));
    if (rejected.length > 0) {
      return {
        ok: false,
        error: bridgeError(
          'adjustment-rejected',
          `this request would need adjustments, and adjustments is set to "reject": ${rejected.join(', ')}`,
        ),
      };
    }
  }

  const { tools } = resolved.value;
  // The default header says there are no tools. A header the owner wrote is never replaced.
  const header = tools.length > 0 && config.systemHeader === DEFAULT_SYSTEM_HEADER ? TOOLS_SYSTEM_HEADER : config.systemHeader;

  return {
    ok: true,
    value: {
      responseModel: resolved.value.responseModel,
      claudeModel: resolved.value.claudeModel,
      systemPrompt: [header, ...split.value.systemTexts],
      history: split.value.history,
      livePrompt: split.value.livePrompt,
      params: resolved.value.params,
      adjustments,
      ...(tools.length > 0 ? { tools } : {}),
      ...(split.value.endsOnToolResults ? { endsOnToolResults: true as const } : {}),
    },
  };
}
