namespace Lyra.Catalog.Api.Repositories;

/// <summary>One user who owns an enriched global track, with that user's local track id.</summary>
public sealed record TrackEnrichmentLink(Guid UserId, string LocalTrackId);

public sealed record TrackEnrichmentApplyResult(
    bool Applied,
    IReadOnlyList<TrackEnrichmentLink> LinkedUsers);
