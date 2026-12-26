# Task #25 (REQUIRED): Estimates and projections

1. Cost and time statistics service: from LlmCall and GeneratedContent records compute, per site and model, the averages and percentiles (p50, p90) of input tokens, output tokens, cost, and seconds per generation; null-safe when there is no data or the price table lacks the model.
2. Projection: GET /api/sites/:id/projection returns, for the items still PENDING, the estimated total generation cost and time at the site's concurrency and rate limit, with a low, expected and high range (p50 and p90) and the assumptions used. Refuse to give a number (return "insufficient data") with fewer than 5 samples and say how many samples are needed; with a mock provider flag the numbers as "mock data, not real". Use the existing price table; document how to update it.
3. Use the projection in the batch dry run (cost estimate shown before creating a GENERATE batch) without changing the existing guards.
4. Dashboard: a card on the Dashboard page showing remaining items, estimated cost range, estimated time, samples used, and the mock warning.
5. Tests: statistics maths, percentiles, null handling, projection ranges, insufficient data, mock flag, route auth and workspace isolation, UI card states.
