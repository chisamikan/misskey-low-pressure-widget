// 運用者に知らせる Issue を、GitHub API で操作する最小クライアント（GitHub Actions の GITHUB_TOKEN を使う。ワークフローに issues: write が必要）。

export type Repo = { api: string; repo: string; token: string };

export class GitHubError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
	/** リポジトリの Issues がオフ（フォークしたリポジトリは最初はオフ） */
	get issuesDisabled() {
		return this.status === 410;
	}
}

async function gh<T = unknown>(r: Repo, method: string, path: string, body?: unknown): Promise<T> {
	const res = await fetch(`${r.api}/repos/${r.repo}${path}`, {
		method,
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${r.token}`,
			'X-GitHub-Api-Version': '2022-11-28',
			...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await res.text();
	if (!res.ok) throw new GitHubError(res.status, `GitHub ${method} ${path}: HTTP ${res.status} ${text}`);
	return (text ? JSON.parse(text) : null) as T;
}

export async function issueIsOpen(r: Repo, number: number): Promise<boolean> {
	return (await gh<{ state: string }>(r, 'GET', `/issues/${number}`)).state === 'open';
}

export async function createIssue(r: Repo, title: string, body: string): Promise<number> {
	return (await gh<{ number: number }>(r, 'POST', '/issues', { title, body })).number;
}

export async function commentIssue(r: Repo, number: number, body: string): Promise<void> {
	await gh(r, 'POST', `/issues/${number}/comments`, { body });
}

export async function updateIssue(r: Repo, number: number, fields: { body?: string; state?: 'closed' }): Promise<void> {
	await gh(r, 'PATCH', `/issues/${number}`, fields);
}
