# Future-source text-read clarification — proposal only

No current prompt, mandatory input, runner, model, deadline, score or attempt changes. This text is not a blind input for Loop11 and must not be sent to its remaining auditors. No pilot or retry is proposed.

The completed ordinary Kiro streams expose a tool distinction that the current full-read instructions do not explain explicitly: a response can contain `[truncated N chars]` inside the returned document while still supplying a continuation offset for the original larger read. Following that offset reads later content but leaves the omitted earlier text unread. The Loop11 g1 and g2 raw reports, streams and access receipts remain immutable and ineligible; this proposal does not repair them or inherit their scores.

Proposed neutral paragraph for a future frozen mandatory manifest, subject to coordinator disposition:

> Check the actual returned text for every required read. A response containing `[truncated ...]`, a head/tail omission, or another clipping notice is only a partial read, even if it provides a continuation offset. Following that offset does not recover omitted text in the earlier range. Re-read the omitted range from its beginning in smaller bounded requests until the complete range is returned. Start with at most 100 lines per file-read request, reduce further if any response is clipped, and continue through the entire document. A hash, line count, projection, summary, or claimed sequence of requested offsets is not a substitute for returned content. Report any remaining gap as partial or unread. Keep the same full-document requirement, exact input paths and prohibition on derivative files.

This clarifies access verification only. It adds no scoring rule or implementation finding and does not relax mandatory reads. It does not authorize output enumeration, extra tools, session-store inspection, another provider, model fallback, deadline extensions or additional attempts. No current-source adoption is requested.
