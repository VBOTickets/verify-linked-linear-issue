import {
	AuthenticationLinearError,
	InvalidInputLinearError,
	NetworkLinearError,
	RatelimitedLinearError,
	UnknownLinearError,
} from "@linear/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type IssueClient, verifyLinearIssue } from "./linear-client";

function fakeClient(issue: unknown): IssueClient {
	return { issue: vi.fn().mockResolvedValue(issue) } as unknown as IssueClient;
}

function fakeClientRejecting(error: unknown): IssueClient {
	return { issue: vi.fn().mockRejectedValue(error) } as unknown as IssueClient;
}

describe("verifyLinearIssue", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("resolves an existing issue with its title, state, and url", async () => {
		const client = fakeClient({
			id: "abc-uuid",
			identifier: "ENG-123",
			title: "Fix login bug",
			url: "https://linear.app/acme/issue/ENG-123/fix-login-bug",
			state: Promise.resolve({ name: "In Progress", type: "started" }),
		});

		const result = await verifyLinearIssue("ENG-123", client);

		expect(result).toEqual({
			exists: true,
			title: "Fix login bug",
			stateName: "In Progress",
			stateType: "started",
			url: "https://linear.app/acme/issue/ENG-123/fix-login-bug",
		});
	});

	it("treats an InvalidInput error as not-found rather than throwing", async () => {
		const client = fakeClientRejecting(
			new InvalidInputLinearError({ message: "invalid id" }, []),
		);

		const result = await verifyLinearIssue("BOGUS-99999", client);

		expect(result).toEqual({ exists: false });
	});

	it("treats an unwrapped TypeError (null-data construction) as not-found", async () => {
		const client = fakeClientRejecting(
			new TypeError("Cannot read properties of null (reading 'id')"),
		);

		const result = await verifyLinearIssue("BOGUS-99999", client);

		expect(result).toEqual({ exists: false });
	});

	it("classifies an authentication error", async () => {
		const client = fakeClientRejecting(
			new AuthenticationLinearError({ message: "bad key" }, []),
		);

		await expect(verifyLinearIssue("ENG-1", client)).rejects.toMatchObject({
			kind: "auth",
		});
	});

	it("classifies a rate-limit error", async () => {
		const client = fakeClientRejecting(
			new RatelimitedLinearError({ message: "slow down" }, []),
		);

		await expect(verifyLinearIssue("ENG-1", client)).rejects.toMatchObject({
			kind: "rate-limit",
		});
	});

	it("classifies a network error", async () => {
		const client = fakeClientRejecting(
			new NetworkLinearError({ message: "offline" }, []),
		);

		await expect(verifyLinearIssue("ENG-1", client)).rejects.toMatchObject({
			kind: "network",
		});
	});

	it("falls back to unknown for an unrecognized LinearError type", async () => {
		const client = fakeClientRejecting(
			new UnknownLinearError({ message: "???" }, []),
		);

		await expect(verifyLinearIssue("ENG-1", client)).rejects.toMatchObject({
			kind: "unknown",
		});
	});

	it("falls back to unknown for a plain, unrecognized error", async () => {
		const client = fakeClientRejecting(new Error("boom"));

		await expect(verifyLinearIssue("ENG-1", client)).rejects.toMatchObject({
			kind: "unknown",
		});
	});

	it("classifies a hang as a timeout", async () => {
		vi.useFakeTimers();
		const client: IssueClient = {
			issue: vi.fn(() => new Promise(() => {})),
		} as unknown as IssueClient;

		const resultPromise = verifyLinearIssue("ENG-1", client);
		const assertion = expect(resultPromise).rejects.toMatchObject({
			kind: "timeout",
		});
		await vi.advanceTimersByTimeAsync(10_001);
		await assertion;
	});
});
