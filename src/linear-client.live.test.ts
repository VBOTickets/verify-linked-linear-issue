import { LinearClient } from "@linear/sdk";
import { describe, expect, it } from "vitest";
import { verifyLinearIssue } from "./linear-client";

const apiKey = process.env.LINEAR_API_KEY ?? "";
const existingId = process.env.LINEAR_SMOKE_EXISTING ?? "";
const missingId = process.env.LINEAR_SMOKE_MISSING ?? "";
const enabled = apiKey !== "" && existingId !== "" && missingId !== "";

describe.runIf(enabled)("verifyLinearIssue (live)", () => {
	it("confirms a real issue exists", async () => {
		const client = new LinearClient({ apiKey });
		const result = await verifyLinearIssue(existingId, client);
		expect(result.exists).toBe(true);
		expect(result.url).toMatch(/^https:\/\/linear\.app\//);
	});

	it("reports a bogus identifier as not existing (not as an API error)", async () => {
		const client = new LinearClient({ apiKey });
		const result = await verifyLinearIssue(missingId, client);
		expect(result).toEqual({ exists: false });
	});
});
