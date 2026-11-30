namespace Lyra.Catalog.Api.DTOs.Requests;

/// <summary>Local track ids whose enrichment status the client is watching.</summary>
public sealed record EnrichmentStatusRequest(IReadOnlyList<string> LocalTrackIds);
