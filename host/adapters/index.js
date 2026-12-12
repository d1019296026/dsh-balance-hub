import * as antigravity from './antigravity.js';
import * as bailian from './bailian.js';
import * as deepseek from './deepseek.js';
import * as hunyuan from './hunyuan.js';
import * as kimiCoding from './kimi-coding.js';
import * as kimi from './kimi.js';
import * as mimo from './mimo.js';
import * as minimaxCoding from './minimax-coding.js';
import * as minimax from './minimax.js';
import * as volcengineCoding from './volcengine-coding.js';
import * as volcengine from './volcengine.js';
import * as zhipuCoding from './zhipu-coding.js';
import * as zhipu from './zhipu.js';
import * as stepfun from './stepfun.js';
import * as stepfunPlan from './stepfun-plan.js';
import * as opendesign from './opendesign.js';
import * as opendesignPlan from './opendesign-plan.js';

export const ADAPTERS = Object.freeze({
  deepseek,
  zhipu,
  'zhipu-coding': zhipuCoding,
  minimax,
  'minimax-coding': minimaxCoding,
  kimi,
  'kimi-coding': kimiCoding,
  stepfun,
  'stepfun-plan': stepfunPlan,
  opendesign,
  'opendesign-plan': opendesignPlan,
  bailian,
  hunyuan,
  volcengine,
  'volcengine-coding': volcengineCoding,
  mimo,
  antigravity,
});
