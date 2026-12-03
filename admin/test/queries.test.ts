import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { biggestMovers, countRuns, dailyChanges, productNames, productUrl, recentRuns, runsSummary, storeSummaries } from '../src/queries';
import { prepareReadOnlyDatabase } from './db';

let sql: postgres.Sql;

beforeAll(async () => {
  sql = await prepareReadOnlyDatabase();
});

afterAll(async () => {
  await sql?.end();
});

describe('storeSummaries', () => {
  it('counts active products and SKUs, new products and stale SKUs per active store', async () => {
    const stores = await storeSummaries(sql);
    const sinsa = stores.find((store) => store.key === 'sinsa_ni')!;
    expect(sinsa).toMatchObject({
      name: 'SINSA',
      productsActive: 2,
      skusActive: 2,
      productsNew7d: 1,
      skusStale: 1,
    });
  });

  it('counts price drops and rises of the last 7 days, not first sightings or list-price-only events', async () => {
    const stores = await storeSummaries(sql);
    expect(stores.find((store) => store.key === 'sinsa_ni')).toMatchObject({ priceDrops7d: 1, priceRises7d: 1 });
    expect(stores.find((store) => store.key === 'siman_ni')).toMatchObject({ priceDrops7d: 0, priceRises7d: 0 });
  });

  it('gives each store its latest run, including one still running', async () => {
    const stores = await storeSummaries(sql);
    expect(stores.find((store) => store.key === 'sinsa_ni')!.lastRun).toMatchObject({ status: 'running', finishedAt: null });
    expect(stores.find((store) => store.key === 'siman_ni')!.lastRun?.status).toBe('partial');
  });
});

describe('dailyChanges', () => {
  it('returns one row per calendar day, oldest first, ending today in Managua', async () => {
    const days = await dailyChanges(sql, 30);
    const todayInManagua = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Managua' }).format(new Date());
    expect(days).toHaveLength(30);
    expect(days[days.length - 1].day).toBe(todayInManagua);
    expect(days.map((day) => day.day)).toEqual([...days.map((day) => day.day)].sort());
  });

  it('adds up the drops and rises inside the range only', async () => {
    const sum = (rows: { drops: number; rises: number }[]) =>
      rows.reduce((total, row) => ({ drops: total.drops + row.drops, rises: total.rises + row.rises }), { drops: 0, rises: 0 });
    expect(sum(await dailyChanges(sql, 7))).toEqual({ drops: 1, rises: 1 });
    expect(sum(await dailyChanges(sql, 30))).toEqual({ drops: 1, rises: 2 });
  });

  it('counts only the picked store, still one row per day', async () => {
    const sum = (rows: { drops: number; rises: number }[]) => rows.reduce((acc, row) => ({ drops: acc.drops + row.drops, rises: acc.rises + row.rises }), { drops: 0, rises: 0 });
    const siman = await dailyChanges(sql, 30, 'siman_ni');
    expect(siman).toHaveLength(30);
    expect(sum(siman)).toEqual({ drops: 0, rises: 1 });
    expect(sum(await dailyChanges(sql, 30, 'sinsa_ni'))).toEqual({ drops: 1, rises: 1 });
  });
});

describe('biggestMovers', () => {
  it('orders the changes of the range by size of the relative change', async () => {
    const movers = await biggestMovers(sql, 30, 10);
    expect(movers.map((mover) => [mover.skuName, mover.previousPrice, mover.price])).toEqual([
      ['Perfume 50 ml', 200, 300],
      ['Cemento 42.5 kg', 100, 80],
      ['Cemento 42.5 kg', 80, 90],
    ]);
    expect(movers[0].change).toBeCloseTo(0.5);
    expect(movers[1].change).toBeCloseTo(-0.2);
  });

  it('links each change to the SKU page at its store', async () => {
    const [perfume] = await biggestMovers(sql, 30, 1);
    expect(perfume.url).toBe('https://ni.siman.com/perfume-4/p?skuId=41');
  });

  it('builds store links from the base URL, slug and SKU', () => {
    expect(productUrl('https://www.sinsa.com.ni/', 'cemento-gris', '100397771')).toBe('https://www.sinsa.com.ni/cemento-gris/p?skuId=100397771');
  });

  it('keeps only the changes of the picked store', async () => {
    const siman = await biggestMovers(sql, 30, 10, 'siman_ni');
    expect(siman.map((mover) => mover.skuName)).toEqual(['Perfume 50 ml']);
    expect(await biggestMovers(sql, 30, 10, 'walmart_ni')).toEqual([]);
  });

  it('respects the range and the limit', async () => {
    expect(await biggestMovers(sql, 7, 10)).toHaveLength(2);
    expect(await biggestMovers(sql, 30, 1)).toHaveLength(1);
  });
});

describe('runs', () => {
  it('lists the newest runs first, with their counters and number of errors', async () => {
    const runs = await recentRuns(sql, 50);
    expect(runs.map((run) => run.id)).toEqual([4, 3, 2, 1]);
    expect(runs[2]).toMatchObject({ storeKey: 'sinsa_ni', status: 'failed', categoriesFail: 5, errorCount: 2 });
    expect(runs[0].finishedAt).toBeNull();
  });

  it('pages with limit and offset, and counts every run', async () => {
    expect((await recentRuns(sql, 2)).map((run) => run.id)).toEqual([4, 3]);
    expect((await recentRuns(sql, 2, 2)).map((run) => run.id)).toEqual([2, 1]);
    expect(await recentRuns(sql, 2, 4)).toEqual([]);
    expect(await countRuns(sql)).toBe(4);
  });

  it('summarises the finished runs of the last 7 days', async () => {
    expect(await runsSummary(sql)).toEqual({ finished7d: 2, successful7d: 1, averageDurationSeconds7d: 450 });
  });

  it('lists, counts and summarises only the runs of the picked store', async () => {
    expect((await recentRuns(sql, 10, 0, 'siman_ni')).map((run) => run.id)).toEqual([1]);
    expect(await countRuns(sql, 'sinsa_ni')).toBe(3);
    expect(await runsSummary(sql, 'sinsa_ni')).toEqual({ finished7d: 2, successful7d: 1, averageDurationSeconds7d: 450 });
    expect(await runsSummary(sql, 'siman_ni')).toEqual({ finished7d: 0, successful7d: 0, averageDurationSeconds7d: null });
  });
});

describe('productNames', () => {
  it('names products logged by SKU id or by URL slug, per store, and leaves out unknown ones', async () => {
    const names = await productNames(sql, [
      { storeKey: 'sinsa_ni', product: '11' },
      { storeKey: 'sinsa_ni', product: 'pintura-2' },
      { storeKey: 'siman_ni', product: '11' },
      { storeKey: 'sinsa_ni', product: 'no-existe' },
    ]);
    expect(Object.fromEntries(names)).toEqual({ 'sinsa_ni:11': 'Cemento 42.5 kg', 'sinsa_ni:pintura-2': 'Pintura' });
  });

  it('asks nothing for an empty list', async () => {
    expect((await productNames(sql, [])).size).toBe(0);
  });
});
