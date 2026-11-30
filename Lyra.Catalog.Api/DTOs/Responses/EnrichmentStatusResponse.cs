namespace Lyra.Catalog.Api.DTOs.Responses;

/// <summary>Whether one owned track has finished enrichment.</summary>
public sealed record EnrichmentStatusResponse(string LocalTrackId, bool IsEnriched);
