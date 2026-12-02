import test from 'node:test';
import assert from 'node:assert/strict';
import { usageFields } from '../server/completion.js';
import { aggregate } from '../server/metrics.js';

test('用量明细分别记录输入、输出、推理、缓存和上游费用', () => {
  const usage = {
    prompt_tokens: 100, completion_tokens: 40, total_tokens: 140,
    prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 10, audio_tokens: 4, image_tokens: 3 },
    completion_tokens_details: { reasoning_tokens: 20, audio_tokens: 5, accepted_prediction_tokens: 2, rejected_prediction_tokens: 1 },
    cost: .001, cost_details: { upstream_inference_cost: .0008, upstream_inference_prompt_cost: .0003, upstream_inference_completions_cost: .0005 },
    credit: 8, cache_discount: -.002,
  };
  const fields = usageFields(usage);
  assert.equal(fields.cachedTokens, 60);
  assert.equal(fields.cacheWriteTokens, 10);
  assert.equal(fields.cacheHitRate, .6);
  assert.equal(fields.reasoningTokens, 20);
  assert.equal(fields.inputAudioTokens, 4);
  assert.equal(fields.inputImageTokens, 3);
  assert.equal(fields.outputAudioTokens, 5);
  assert.equal(fields.acceptedPredictionTokens, 2);
  assert.equal(fields.rejectedPredictionTokens, 1);
  assert.equal(fields.inputCost, .0003);
  assert.equal(fields.outputCost, .0005);
  assert.deepEqual(fields.usageDetails, usage);
  const summary = aggregate([{ ts: Date.now(), ok: true, ...fields }]);
  assert.equal(summary.totalTokens, 140);
  assert.equal(summary.cachedTokens, 60);
  assert.equal(summary.cacheWriteTokens, 10);
});

test('缺失用量保持未知，真实零值保留，原始明细不收集字符串', () => {
  const empty = usageFields(undefined);
  assert.equal(empty.cachedTokens, null);
  assert.equal(empty.cost, null);
  assert.equal(empty.usageDetails, null);
  const fields = usageFields({ prompt_tokens: 20, cost: 0, prompt_tokens_details: { cached_tokens: 0 }, private_prompt: '敏感文本', metadata: { token: 'secret', count: 2 }, choices: ['对话正文'] });
  assert.equal(fields.cachedTokens, 0);
  assert.equal(fields.cacheHitRate, 0);
  assert.equal(fields.cost, 0);
  assert.equal(fields.cacheWriteTokens, null);
  assert.equal(JSON.stringify(fields).includes('敏感文本'), false);
  assert.equal(JSON.stringify(fields).includes('secret'), false);
  assert.equal(JSON.stringify(fields).includes('对话正文'), false);
  assert.deepEqual(fields.usageDetails.metadata, { count: 2 });
});
