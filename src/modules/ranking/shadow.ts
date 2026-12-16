// Offline only. No database, serving-path import, output weights, user IDs or
// new telemetry. Input is a reviewed snapshot of pre-exposure numeric features
// and independent relevance judgments. Device playback errors are not labels.
import { performance } from 'node:perf_hooks';
import { diversityService } from './diversity.service';
import { RANKING_CONFIG } from './ranking.config';
import { RankingFeatures } from './ranking.interface';
import { scoringService } from './scoring.service';

type Item = {
  id: number; creator: number; topic: number; format: 'image' | 'text' | 'video';
  eligible: boolean; relevant: boolean | null; bytes: number; features: RankingFeatures;
};
type Window = { viewer: number; time: number; items: Item[] };
export type RankingReplay = { version: number; train: Window[]; holdout: Window[] };

const pageSize = 20;
const inputs = (f: RankingFeatures) => [1, f.interestScore, f.watchScore, f.completionRatio,
  f.engagementRate, f.sharesScore, f.bookmarksScore, f.followScore, f.relationshipScore, f.freshnessScore];
const unit = (n: number) => Number.isFinite(n) && n >= 0 && n <= 1;
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;

function validate(replay: RankingReplay) {
  if (replay.version !== RANKING_CONFIG.feedAlgorithmVersion) throw Error('Wrong rule version');
  if (!Array.isArray(replay.train) || !Array.isArray(replay.holdout) ||
    !replay.train.length || replay.holdout.length < 20) throw Error('Insufficient training or holdout coverage');
  const viewers = new Set<number>();
  const classes = new Set<boolean>();
  let lastTrainingTime = 0;
  for (const arm of [replay.train, replay.holdout]) {
    for (const { viewer, time, items } of arm) {
      if (!positive(viewer) || viewers.has(viewer)) throw Error('Require one distinct window per viewer');
      viewers.add(viewer);
      if (!positive(time)) throw Error('Invalid time');
      if (arm === replay.train) lastTrainingTime = Math.max(lastTrainingTime, time);
      else if (time <= lastTrainingTime) throw Error('Holdout must follow training');
      if (!Array.isArray(items) || items.length > RANKING_CONFIG.candidateLimits.forYou) throw Error('Candidate budget exceeded');
      const seen = new Set<number>();
      let allowed = 0;
      for (const item of items) {
        if (!positive(item.id) || seen.has(item.id)) throw Error('Invalid or repeated item');
        seen.add(item.id);
        if (typeof item.eligible !== 'boolean') throw Error('Eligibility missing');
        if (!item.eligible) continue;
        if (typeof item.relevant !== 'boolean') throw Error('Missing relevance judgment');
        if (arm === replay.train) classes.add(item.relevant);
        const { creator, topic, bytes, features, format } = item;
        if (!positive(creator) || !positive(topic) || !positive(bytes) || bytes > 1_000_000 ||
          !['image', 'text', 'video'].includes(format) || !inputs(features).every(unit) ||
          !unit(features.watchRatio) || !unit(features.viewScore) || !unit(features.negativeMultiplier) || typeof features.isColdStart !== 'boolean') {
          throw Error('Invalid feature snapshot');
        }
        allowed++;
      }
      if (allowed < pageSize) throw Error('Insufficient eligible supply');
    }
  }
  if (classes.size < 2) throw Error('Need both positive and negative training labels');
}

// Pointwise logistic regression, fixed passes, balanced by viewer. Fit only
// on the earlier block. No model selection, tuning or retraining on holdout.
function fit(train: Window[]) {
  const weights = Array<number>(10).fill(0);
  const predict = (x: number[]) => 1 / (1 + Math.exp(-x.reduce((v, n, i) => v + weights[i] * n, 0)));
  const samples = train.map(page => page.items.filter(x => x.eligible).map(row => ({
    x: inputs(row.features), y: Number(row.relevant),
  })));
  for (let step = 0; step < 24; step++) {
    const gradient = weights.map(() => 0);
    for (const page of samples) for (const { x, y } of page) {
      const err = (y - predict(x)) / page.length;
      for (let i = 0; i < x.length; i++) gradient[i] += err * x[i];
    }
    for (let i = 0; i < weights.length; i++) weights[i] += gradient[i] / samples.length;
  }
  return (f: RankingFeatures) => predict(inputs(f));
}

function score(window: Window, predict?: ReturnType<typeof fit>) {
  const start = performance.now();
  const scored = window.items.filter(row => row.eligible).map(row => {
    const post = { _id: row.id, user: row.creator, mediaType: row.format, hashtags: [row.topic] };
    const result = scoringService.scoreForYouCandidate(post, row.features);
    if (predict) {
      const floor = result.isExploration ? RANKING_CONFIG.exploration.coldStartBoost * row.features.freshnessScore : 0;
      result.finalScore = Math.max(floor, predict(row.features)) * row.features.negativeMultiplier;
    }
    return result;
  });
  const top = diversityService.orderForYou(scored, pageSize, false).slice(0, pageSize);
  const ms = performance.now() - start;
  const lookup = new Map(window.items.map(item => [item.id, item]));
  const counts = new Map<number, number>();
  let yes = 0, bytes = 2 + pageSize - 1;
  for (const { post } of top) {
    const item = lookup.get(post._id);
    if (!item?.eligible) throw Error('Repeated or prohibited item');
    lookup.delete(post._id);
    counts.set(item.creator, (counts.get(item.creator) ?? 0) + 1);
    yes += Number(item.relevant);
    bytes += item.bytes;
  }
  if (top.length !== pageSize) throw Error('Incomplete page');
  return { yes, creators: counts.size, mostFromOneCreator: Math.max(...counts.values()), ms, bytes };
}

function summarize(pages: ReturnType<typeof score>[]) {
  const p95 = (key: 'ms' | 'bytes') => pages.map(p => p[key]).sort((a, b) => a - b)[Math.ceil(0.95 * pages.length) - 1];
  const total = (key: 'yes' | 'creators' | 'mostFromOneCreator') => pages.reduce((sum, p) => sum + p[key], 0);
  const impressions = pages.length * pageSize;
  return {
    yes: total('yes'), relevance: total('yes') / impressions, creators: total('creators') / pages.length,
    maxShare: total('mostFromOneCreator') / impressions, rankP95Ms: p95('ms'), itemsP95Bytes: p95('bytes')
  };
}

export function shadowReplay(data: RankingReplay) {
  validate(data);
  const predict = fit(data.train);
  const control = [], shadow = [];
  for (const [index, window] of data.holdout.entries()) {
    if (index % 2 === 0) control.push(score(window));
    shadow.push(score(window, predict));
    if (index % 2 !== 0) control.push(score(window));
  }
  const baseline = summarize(control);
  const challenger = summarize(shadow);
  const reasons = [];
  // Compare integer counts to preserve an exact five-point threshold.
  if ((challenger.yes - baseline.yes) * 100 < 5 * pageSize * data.holdout.length) reasons.push('relevance');
  if (challenger.creators < baseline.creators || challenger.maxShare > baseline.maxShare) reasons.push('diversity');
  if (challenger.rankP95Ms > 100) reasons.push('latency');
  if (challenger.itemsP95Bytes > Math.min(35000, baseline.itemsP95Bytes)) reasons.push('bytes');
  return { serving: 'rules-' + data.version, holdoutViewers: data.holdout.length, baseline, challenger, reasons };
}
