namespace Lyra.Enrichment.Worker.Tests.TestDoubles;

using Lyra.Enrichment.Worker.Services.Metadata;

internal sealed class FakeTrackMetadataResolver(
    Func<string, string, string?, int, CancellationToken, Task<IReadOnlyList<ResolvedTrackQuery>>> handler)
    : ITrackMetadataResolver
{
    public int Calls { get; private set; }

    public string? LastTitle { get; private set; }

    public string? LastArtist { get; private set; }

    public Task<IReadOnlyList<ResolvedTrackQuery>> ResolveAsync(
        string title,
        string artist,
        string? album,
        int durationSeconds,
        CancellationToken ct)
    {
        Calls++;
        LastTitle = title;
        LastArtist = artist;
        return handler(title, artist, album, durationSeconds, ct);
    }
}
