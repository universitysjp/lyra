namespace Lyra.Enrichment.Worker.Services.Metadata;

/// <summary>
/// Canonical metadata to use for a lyrics lookup. Resolver output is query-only and never
/// replaces the track metadata the client sent.
/// </summary>
public sealed record ResolvedTrackQuery(
    string Title,
    string Artist,
    string? Album,
    int? DurationSeconds,
    double Confidence);
