import { describe, expect, it } from "vitest";
import { extractLinearIssue } from "./extract-issue";
import type { ExtractOptions, PullRequestData } from "./types";

function pr(overrides: Partial<PullRequestData> = {}): PullRequestData {
	return {
		number: 1,
		headSha: "abc123",
		title: "",
		body: "",
		branch: "",
		comments: [],
		...overrides,
	};
}

function options(overrides: Partial<ExtractOptions> = {}): ExtractOptions {
	return {
		searchIn: ["title", "body", "branch", "comments"],
		teamKeys: [],
		minTeamKeyLength: 2,
		...overrides,
	};
}

describe("extractLinearIssue", () => {
	it("matches an identifier in the title", () => {
		const result = extractLinearIssue(
			pr({ title: "ENG-123: fix login bug" }),
			options(),
		);
		expect(result).toEqual({
			found: true,
			issueId: "ENG-123",
			source: "title",
		});
	});

	it("matches an identifier inside a pasted Linear URL in the body", () => {
		const result = extractLinearIssue(
			pr({
				body: "See https://linear.app/acme/issue/ENG-456/some-slug for details",
			}),
			options(),
		);
		expect(result).toEqual({ found: true, issueId: "ENG-456", source: "body" });
	});

	it("matches magic words in the body", () => {
		const result = extractLinearIssue(pr({ body: "Fixes ENG-789" }), options());
		expect(result).toEqual({ found: true, issueId: "ENG-789", source: "body" });
	});

	it("matches an identifier inside a PR comment", () => {
		const result = extractLinearIssue(
			pr({ comments: ["unrelated", "Linked to ENG-321"] }),
			options(),
		);
		expect(result).toEqual({
			found: true,
			issueId: "ENG-321",
			source: "comments",
		});
	});

	it("respects searchIn priority order (title before body)", () => {
		const result = extractLinearIssue(
			pr({ title: "ENG-1 in title", body: "ENG-2 in body" }),
			options(),
		);
		expect(result).toEqual({ found: true, issueId: "ENG-1", source: "title" });
	});

	it("does not match when a letter is glued directly before the key (title/body)", () => {
		const result = extractLinearIssue(
			pr({ title: "xENG-123 refactor" }),
			options(),
		);
		expect(result.found).toBe(false);
	});

	it("does not match when a letter is glued directly after the number", () => {
		const result = extractLinearIssue(
			pr({ title: "ENG-123abc trailing" }),
			options(),
		);
		expect(result.found).toBe(false);
	});

	it("does not match date-like strings (digit-led, not a valid team key)", () => {
		const result = extractLinearIssue(
			pr({ title: "release/2024-01-01" }),
			options(),
		);
		expect(result.found).toBe(false);
	});

	it("does not match branch names with no trailing digits", () => {
		const result = extractLinearIssue(
			pr({ branch: "renovate/eng-lockfile" }),
			options(),
		);
		expect(result.found).toBe(false);
	});

	it("matches a lowercase branch name and canonicalizes to uppercase", () => {
		const result = extractLinearIssue(
			pr({ branch: "gabriel/eng-123-fix-login-bug" }),
			options(),
		);
		expect(result).toEqual({
			found: true,
			issueId: "ENG-123",
			source: "branch",
		});
	});

	it("does not match branch names case-sensitively in title/body", () => {
		const result = extractLinearIssue(
			pr({ title: "eng-123 lowercase in title" }),
			options(),
		);
		expect(result.found).toBe(false);
	});

	describe("team-keys allow-list", () => {
		it("only matches listed team keys", () => {
			const result = extractLinearIssue(
				pr({ title: "DATA-1 and ENG-2" }),
				options({ teamKeys: ["ENG"] }),
			);
			expect(result).toEqual({
				found: true,
				issueId: "ENG-2",
				source: "title",
			});
		});

		it("bypasses the built-in denylist when explicitly listed", () => {
			const result = extractLinearIssue(
				pr({ title: "ISO-8601 is the date standard" }),
				options({ teamKeys: ["ISO"] }),
			);
			expect(result).toEqual({
				found: true,
				issueId: "ISO-8601",
				source: "title",
			});
		});
	});

	describe("built-in denylist", () => {
		it.each([
			"ISO-8601",
			"RFC-2119",
			"UTC-8",
			"CVE-2024",
			"GPT-4",
			"HTTP-2",
			"UTF-8",
			"SHA-256",
			"AES-256",
			"TLS-1",
			"SSL-3",
			"MD-5",
			"IEEE-754",
			"COVID-19",
			"OAUTH-2",
		])("rejects %s by default", (text) => {
			const result = extractLinearIssue(pr({ title: text }), options());
			expect(result.found).toBe(false);
		});

		it("skips a denylisted token and matches a real identifier later in the same text", () => {
			const result = extractLinearIssue(
				pr({ body: "Encode as UTF-8, fixes ENG-42" }),
				options(),
			);
			expect(result).toEqual({
				found: true,
				issueId: "ENG-42",
				source: "body",
			});
		});
	});

	it("returns not found when nothing matches in any searched source", () => {
		const result = extractLinearIssue(
			pr({ title: "just a title", body: "just a body" }),
			options(),
		);
		expect(result).toEqual({ found: false });
	});

	it("respects a raised min-team-key-length", () => {
		const result = extractLinearIssue(
			pr({ title: "AB-123 too short" }),
			options({ minTeamKeyLength: 3 }),
		);
		expect(result.found).toBe(false);
	});
});
