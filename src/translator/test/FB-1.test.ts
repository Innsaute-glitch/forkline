// FB-1: an image sent as `image/jpg` and `response_format: {"type":"text"}` were refused with a 400.
import { describe, expect, it } from 'vitest';
import { goldenConfig } from '../../test/helpers.js';
import type { ChatRequest } from '../../types.js';
import { translate } from '../index.js';

const image = (type: string) => ({ type: 'image_url' as const, image_url: { url: `data:image/${type};base64,AAAA` } });
const chat = (extra: Record<string, unknown> = {}): ChatRequest => ({
  model: 'claude-sonnet-5-5',
  messages: [{ role: 'user', content: 'Hi' }],
  ...extra,
});

describe('FB-1', () => {
  it('sends image/jpg on as image/jpeg, in the history too, and reports it', () => {
    const request = chat({
      messages: [
        { role: 'user', content: [image('jpg')] },
        { role: 'assistant', content: 'A ferry.' },
        { role: 'user', content: [image('jpg')] },
      ],
    });
    const sent = structuredClone(request);
    const result = translate(request, goldenConfig());
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.history[0]!.content).toEqual([image('jpeg')]);
    expect(result.value.livePrompt.content).toEqual([image('jpeg')]);
    expect(result.value.adjustments).toContain('image-type-corrected');
    expect(request).toEqual(sent);
  });

  it('reports it when only the history has the wrong label', () => {
    const messages = [
      { role: 'user', content: [image('jpg')] },
      { role: 'assistant', content: 'A ferry.' },
      { role: 'user', content: 'Where to?' },
    ];
    const result = translate(chat({ messages }), goldenConfig());
    expect(result.ok && result.value.adjustments).toContain('image-type-corrected');
  });

  it.each([{ type: 'text' }, { type: 'text', json_schema: null }])('accepts response_format %j with no adjustment', (value) => {
    const result = translate(chat({ response_format: value }), goldenConfig());
    expect(result.ok && result.value.adjustments).toEqual(['environment-block-replaced', 'system-header-added']);
  });

  it.each([
    { type: 'json_object' },
    { type: 'json_schema', json_schema: {} },
    { type: 'text', json_schema: {} },
    {},
    'text',
    ['text'],
  ])('still refuses response_format %j', (value) => {
    const result = translate(chat({ response_format: value }), goldenConfig());
    expect(!result.ok && result.error.message).toBe('response_format is not supported');
  });
});
