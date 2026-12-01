import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithRetry } from '../src/openmeteo.ts';

function mockFetch(statuses: number[]) {
	let i = 0;
	return mock.method(globalThis, 'fetch', async () => new Response('x', { status: statuses[i++] }));
}

test('fetchWithRetry: 503 の後に成功すれば結果を返す', async (t) => {
	const f = mockFetch([503, 429, 200]);
	t.after(() => f.mock.restore());
	const res = await fetchWithRetry('http://example', [0, 0, 0]);
	assert.equal(res.status, 200);
	assert.equal(f.mock.callCount(), 3);
});

test('fetchWithRetry: 4xx は再試行しない', async (t) => {
	const f = mockFetch([400]);
	t.after(() => f.mock.restore());
	await assert.rejects(fetchWithRetry('http://example', [0, 0]), /HTTP 400/);
	assert.equal(f.mock.callCount(), 1);
});

test('fetchWithRetry: 回数を使い切ったら失敗する', async (t) => {
	const f = mockFetch([503, 503, 503]);
	t.after(() => f.mock.restore());
	await assert.rejects(fetchWithRetry('http://example', [0, 0]), /3回試行/);
	assert.equal(f.mock.callCount(), 3);
});
