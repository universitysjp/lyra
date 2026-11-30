namespace Lyra.Enrichment.Worker.Services.Metadata;

/// <summary>
/// Best-effort resolver for canonical title/artist metadata. Implementations return an
/// empty list rather than throwing when the upstream service is unavailable, because a
/// metadata miss is never a user-visible enrichment failure. Candidates are ordered by
/// confidence; callers try them in order.
/// </summary>
public interface ITrackMetadataResolver
{
    Task<IReadOnlyList<ResolvedTrackQuery>> ResolveAsync(
        string title,
        string artist,
        string? album,
        int durationSeconds,
        CancellationToken ct);
}
