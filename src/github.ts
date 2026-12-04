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

/** ブランチにあるテキストファイルの中身と sha（書き換えるときに使う） */
export async function readFile(r: Repo, path: string, branch: string): Promise<{ sha: string; text: string }> {
	const f = await gh<{ sha: string; content: string }>(r, 'GET', `/contents/${path}?ref=${encodeURIComponent(branch)}`);
	return { sha: f.sha, text: Buffer.from(f.content, 'base64').toString('utf8') };
}

/** ブランチのテキストファイルを書き換えてコミットする。sha は readFile で読んだときのもの（その後に変わっていれば失敗する） */
export async function writeFile(r: Repo, path: string, branch: string, text: string, sha: string, message: string): Promise<void> {
	await gh(r, 'PUT', `/contents/${path}`, { message, content: Buffer.from(text, 'utf8').toString('base64'), sha, branch });
}

/** リポジトリの Issues がオンか */
export async function hasIssues(r: Repo): Promise<boolean> {
	return (await gh<{ has_issues: boolean }>(r, 'GET', '')).has_issues === true;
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
