import type {
	ExtractOptions,
	ExtractResult,
	PullRequestData,
	Source,
} from "./types";

/**
 * Structurally valid-looking non-Linear tokens (UTF-8, SHA-256, ISO-8601, CVE-2024, ...)
 * that would otherwise match the generic team-key pattern. Bypassed entirely when
 * `teamKeys` is set, since an explicit allow-list is already maximally precise.
 */
const DEFAULT_DENYLIST = new Set([
	"AES",
	"COVID",
	"CVE",
	"GPT",
	"HTTP",
	"IEEE",
	"ISO",
	"MD",
	"OAUTH",
	"RFC",
	"SHA",
	"SSL",
	"TLS",
	"UTC",
	"UTF",
]);

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPattern(
	options: ExtractOptions,
	caseInsensitive: boolean,
): RegExp {
	const flags = caseInsensitive ? "gi" : "g";
	if (options.teamKeys.length > 0) {
		const alternation = options.teamKeys
			.map((key) => escapeRegExp(key.toUpperCase()))
			.join("|");
		return new RegExp(
			`(?<![A-Za-z0-9_])(${alternation})-([1-9][0-9]*)(?![A-Za-z0-9])`,
			flags,
		);
	}
	const min = Math.max(1, options.minTeamKeyLength);
	return new RegExp(
		`(?<![A-Za-z0-9_])([A-Z][A-Z0-9]{${min - 1},9})-([1-9][0-9]*)(?![A-Za-z0-9])`,
		flags,
	);
}

function findMatch(
	text: string,
	options: ExtractOptions,
	caseInsensitive: boolean,
): string | null {
	const pattern = buildPattern(options, caseInsensitive);
	let match: RegExpExecArray | null = pattern.exec(text);
	while (match !== null) {
		const key = match[1].toUpperCase();
		const number = match[2];
		if (options.teamKeys.length === 0 && DEFAULT_DENYLIST.has(key)) {
			match = pattern.exec(text);
			continue;
		}
		return `${key}-${number}`;
	}
	return null;
}

function textsForSource(pr: PullRequestData, source: Source): string[] {
	switch (source) {
		case "comments":
			return pr.comments;
		case "title":
			return [pr.title];
		case "body":
			return [pr.body];
		case "branch":
			return [pr.branch];
		default:
			return [];
	}
}

/**
 * Searches PR fields in `options.searchIn` order for a Linear issue identifier
 * (e.g. ENG-123). Returns the first match found; branch names are matched
 * case-insensitively (Linear's "copy branch name" lowercases identifiers) and
 * canonicalized to uppercase, while title/body/comments are matched as-is.
 */
export function extractLinearIssue(
	pr: PullRequestData,
	options: ExtractOptions,
): ExtractResult {
	for (const source of options.searchIn) {
		const caseInsensitive = source === "branch";
		for (const text of textsForSource(pr, source)) {
			const issueId = findMatch(text, options, caseInsensitive);
			if (issueId) {
				return { found: true, issueId, source };
			}
		}
	}
	return { found: false };
}
