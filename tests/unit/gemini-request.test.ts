import { describe, expect, it } from 'vitest';
import { generateText } from 'ai';

process.env.LLM_PROVIDER = 'google';
process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-key';

describe('the model for the morning plan and journal summary', () => {
  it('sends a plain request to Gemini when that is the provider', async () => {
    const { cheapModel, modelName } = await import('@/lib/agent/model');
    let url = '';
    const fakeFetch = (async (input: RequestInfo | URL) => {
      url = String(input);
      return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    expect((await generateText({ model: cheapModel(fakeFetch), prompt: 'hello' })).text).toBe('ok');
    expect(url).toContain(`models/${modelName()}:generateContent`);
  });

  it('ignores a leftover model name from the other provider', async () => {
    const { pickModel } = await import('@/lib/agent/model');
    expect(pickModel('claude-sonnet-5', 'gemini-2.5-flash', 'google')).toBe('gemini-2.5-flash');
    expect(pickModel('gemini-2.5-pro', 'claude-sonnet-5', 'anthropic')).toBe('claude-sonnet-5');
    expect(pickModel('gemini-2.5-pro', 'gemini-2.5-flash', 'google')).toBe('gemini-2.5-pro');
    expect(pickModel('  ', 'gemini-2.5-flash', 'google')).toBe('gemini-2.5-flash');
    expect(pickModel(undefined, 'x', 'google')).toBe('x');
  });

  it('defaults to Claude when LLM_PROVIDER is unset', async () => {
    const { llmProvider } = await import('@/lib/agent/model');
    const was = process.env.LLM_PROVIDER;
    delete process.env.LLM_PROVIDER;
    expect(llmProvider()).toBe('anthropic');
    process.env.LLM_PROVIDER = 'google';
    expect(llmProvider()).toBe('google');
    if (was) process.env.LLM_PROVIDER = was;
  });

  it('chooses models by provider and lets env override them', async () => {
    const { modelName, keyEnvName } = await import('@/lib/agent/model');
    expect(modelName('google')).toMatch(/^gemini/);
    expect(modelName('anthropic')).toMatch(/^claude/);
    expect(keyEnvName('google')).toBe('GOOGLE_GENERATIVE_AI_API_KEY');
    process.env.CHEAP_MODEL = 'gemini-custom';
    expect(modelName('google')).toBe('gemini-custom');
    delete process.env.CHEAP_MODEL;
  });
});
