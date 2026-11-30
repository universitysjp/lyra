namespace Lyra.Enrichment.Worker.Tests;

using Lyra.AI;
using Lyra.Contracts.AI;
using Lyra.Contracts.Events;
using Lyra.Contracts.Music;
using Lyra.Enrichment.Worker.Models;
using Lyra.Enrichment.Worker.Services.Enrichment;
using Lyra.Enrichment.Worker.Services.Lyrics;
using Lyra.Enrichment.Worker.Services.Metadata;
using Lyra.Enrichment.Worker.Tests.TestDoubles;
using Microsoft.Extensions.Time.Testing;
using Xunit;

public class TrackEnrichmentServiceTests
{
    private static readonly DateTimeOffset Now =
        new(2026, 11, 23, 12, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task EnrichAsync_CacheHitReturnsEventWithoutDependencyCalls()
    {
        var store = new FakeEnrichmentResultStore
        {
            CachedResult = Cached("cached lyrics", "calm", ["ambient"], 2)
        };
        var service = CreateService(store);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("cached lyrics", result.Lyrics);
        Assert.Equal("calm", result.PrimaryMood);
        Assert.Equal(["ambient"], result.Themes);
        Assert.Equal(2, result.EnergyLevel);
        Assert.Equal(Now, result.EnrichedAt);
        Assert.Equal(1, store.GetCalls);
        Assert.Equal(0, store.LockCalls);
    }

    [Fact]
    public async Task EnrichAsync_CacheMissRunsPipelineCachesAndReleasesLock()
    {
        var store = new FakeEnrichmentResultStore();
        var connectionClient = new FakeUserAiConnectionClient((_, _) =>
            Task.FromResult(Connection()));
        const string fullLyrics = "full plain lyrics that must remain intact";
        var metadata = new ResolvedTrackMetadata(
            "Resolved Title",
            "Resolved Artist",
            "Resolved Album",
            214,
            Instrumental: false);
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(new LyricsResult(fullLyrics, "synced lyrics", metadata)));
        var analysisService = new FakeTrackAnalysisService((_, _, _, _) =>
            Task.FromResult(new TrackAnalysis("melancholic", ["night", "loss"], 3)));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(
            store,
            connectionClient,
            lyricsClient,
            analysisService,
            publisher);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal(fullLyrics, result.Lyrics);
        Assert.Equal("synced lyrics", result.SyncedLyrics);
        Assert.Equal(metadata, result.ResolvedMetadata);
        Assert.Equal("melancholic", result.PrimaryMood);
        Assert.Equal(["night", "loss"], result.Themes);
        Assert.Equal(3, result.EnergyLevel);
        Assert.Equal(1, store.SetCalls);
        Assert.NotNull(store.LastSetResult);
        Assert.Equal(fullLyrics, store.LastSetResult.Lyrics);
        Assert.Equal("synced lyrics", store.LastSetResult.SyncedLyrics);
        Assert.Equal(metadata, store.LastSetResult.ResolvedMetadata);
        var publishedLyrics = Assert.Single(publisher.Published);
        Assert.Equal(fullLyrics, publishedLyrics.Lyrics);
        Assert.Equal("synced lyrics", publishedLyrics.SyncedLyrics);
        Assert.Equal(metadata, publishedLyrics.ResolvedMetadata);
        Assert.Equal(SemanticSummaryBuilder.Build(
            "Song Title",
            "Artist",
            "Album",
            "melancholic",
            ["night", "loss"],
            3), result.SemanticSummary);
        Assert.Equal(1, connectionClient.Calls);
        Assert.Equal(1, analysisService.Calls);
        Assert.Equal(fullLyrics, analysisService.LastRequest?.Lyrics);
        Assert.Equal("gpt-test", analysisService.LastConnection?.Model);
        Assert.Equal("session-1", analysisService.LastSessionId);
        Assert.Equal(1, store.LockDisposals);
    }

    [Fact]
    public async Task EnrichAsync_MissingLyricsStillProducesMetadataOnlyEnrichment()
    {
        var store = new FakeEnrichmentResultStore();
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(LyricsResult.Empty));
        var analysisService = new FakeTrackAnalysisService((request, _, _, _) =>
        {
            Assert.Null(request.Lyrics);
            return Task.FromResult(new TrackAnalysis("calm", [], 1));
        });
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            analysisService: analysisService);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Null(result.Lyrics);
        Assert.Equal(1, store.SetCalls);
    }

    [Fact]
    public async Task EnrichAsync_LockContentionIsRetryableAndCallsNoDependencies()
    {
        var store = new FakeEnrichmentResultStore { LockAvailable = false };
        var connectionClient = new FakeUserAiConnectionClient((_, _) =>
            throw new InvalidOperationException("must not be called"));
        var service = CreateService(store, connectionClient);

        var exception = await Assert.ThrowsAsync<EnrichmentLockUnavailableException>(
            () => service.EnrichAsync(Import(), "session-1", CancellationToken.None));

        Assert.Equal(Guid.Parse("11111111-1111-1111-1111-111111111111"), exception.TrackId);
        Assert.Equal(0, connectionClient.Calls);
        Assert.Equal(0, store.SetCalls);
        Assert.Equal(0, store.LockDisposals);
    }

    [Fact]
    public async Task EnrichAsync_ConnectionFailureStillPublishesLyricsBeforeFailing()
    {
        var store = new FakeEnrichmentResultStore();
        var connectionClient = new FakeUserAiConnectionClient((_, _) =>
            throw new InvalidOperationException("gRPC is unavailable"));
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(new LyricsResult("plain lyrics", "synced lyrics")));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(
            store,
            connectionClient,
            lyricsClient,
            publisher: publisher);

        await Assert.ThrowsAsync<InvalidOperationException>(
            () => service.EnrichAsync(Import(), "session-1", CancellationToken.None));

        var published = Assert.Single(publisher.Published);
        Assert.Equal("plain lyrics", published.Lyrics);
        Assert.Equal("synced lyrics", published.SyncedLyrics);
        Assert.Equal(0, store.SetCalls);
        Assert.Equal(1, store.LockDisposals);
    }

    [Fact]
    public async Task EnrichAsync_AnalysisFailureStillPublishesLyrics()
    {
        var store = new FakeEnrichmentResultStore();
        var analysisService = new FakeTrackAnalysisService((_, _, _, _) =>
            throw new AiProviderException(
                AiProvider.OpenAI,
                statusCode: 503,
                isTransient: true,
                "Provider unavailable.",
                nameof(AiProviderException)));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(
            store,
            analysisService: analysisService,
            publisher: publisher);

        await Assert.ThrowsAsync<AiProviderException>(
            () => service.EnrichAsync(Import(), "session-1", CancellationToken.None));

        Assert.Single(publisher.Published);
        Assert.Equal(0, store.SetCalls);
        Assert.Equal(1, store.LockDisposals);
        Assert.Null(store.CachedResult);
    }

    [Fact]
    public async Task EnrichAsync_SecondCacheCheckAfterLockReusesConcurrentResult()
    {
        var cached = Cached("winner lyrics", "energetic", ["dance"], 9);
        var store = new FakeEnrichmentResultStore();
        store.EnqueueGet(null, cached);
        var connectionClient = new FakeUserAiConnectionClient((_, _) =>
            throw new InvalidOperationException("must not be called"));
        var service = CreateService(store, connectionClient);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("winner lyrics", result.Lyrics);
        Assert.Equal(2, store.GetCalls);
        Assert.Equal(1, store.LockCalls);
        Assert.Equal(1, store.LockDisposals);
        Assert.Equal(0, connectionClient.Calls);
        Assert.Equal(0, store.SetCalls);
    }

    [Fact]
    public async Task EnrichAsync_CachedResultWithoutLyricsFetchesAndMergesLateLyrics()
    {
        var store = new FakeEnrichmentResultStore
        {
            CachedResult = Cached(null, "calm", ["ambient"], 2)
        };
        var connectionClient = new FakeUserAiConnectionClient((_, _) =>
            throw new InvalidOperationException("AI must not be called for a cached result"));
        var analysisService = new FakeTrackAnalysisService((_, _, _, _) =>
            throw new InvalidOperationException("AI must not be called for a cached result"));
        var metadata = new ResolvedTrackMetadata("Resolved", "Artist", "Album", 214, false);
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(new LyricsResult("late lyrics", "late synced", metadata)));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(
            store,
            connectionClient,
            lyricsClient,
            analysisService,
            publisher);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("late lyrics", result.Lyrics);
        Assert.Equal("late synced", result.SyncedLyrics);
        Assert.Equal(metadata, result.ResolvedMetadata);
        Assert.Equal(1, store.SetCalls);
        Assert.Equal(metadata, store.LastSetResult?.ResolvedMetadata);
        Assert.Equal(metadata, Assert.Single(publisher.Published).ResolvedMetadata);
        Assert.Equal(0, connectionClient.Calls);
        Assert.Equal(0, analysisService.Calls);
    }

    [Fact]
    public async Task EnrichAsync_CachedLyricsWithoutMetadataBackfillsMetadata()
    {
        var store = new FakeEnrichmentResultStore
        {
            CachedResult = Cached("cached lyrics", "calm", ["ambient"], 2) with
            {
                ResolvedMetadata = null
            }
        };
        var metadata = new ResolvedTrackMetadata("Resolved", "Artist", "Album", 214, false);
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(new LyricsResult("cached lyrics", null, metadata)));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(store, lyricsClient: lyricsClient, publisher: publisher);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("cached lyrics", result.Lyrics);
        Assert.Equal(metadata, result.ResolvedMetadata);
        Assert.Equal(1, store.SetCalls);
        Assert.Equal(metadata, Assert.Single(publisher.Published).ResolvedMetadata);
    }

    [Fact]
    public async Task EnrichAsync_CachedResultWithoutLyricsStillReturnsWhenNoneAreFound()
    {
        var cached = Cached(null, "calm", ["ambient"], 2);
        var store = new FakeEnrichmentResultStore { CachedResult = cached };
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(LyricsResult.Empty));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(store, lyricsClient: lyricsClient, publisher: publisher);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Null(result.Lyrics);
        Assert.Equal("calm", result.PrimaryMood);
        Assert.Equal(0, store.SetCalls);
        Assert.Empty(publisher.Published);
    }

    [Fact]
    public async Task EnrichAsync_LocalLyricsMissRetriesWithResolvedMetadata()
    {
        var store = new FakeEnrichmentResultStore();
        var metadata = new ResolvedTrackMetadata(
            "Resolved Title",
            "Resolved Artist",
            "Resolved Album",
            214,
            Instrumental: false);
        var calls = new List<(string Title, string Artist, int Duration)>();
        var lyricsClient = new FakeLyricsClient((title, artist, _, duration, _) =>
        {
            calls.Add((title, artist, duration));
            return Task.FromResult(
                title == "Resolved Title"
                    ? new LyricsResult("resolved lyrics", "resolved synced", metadata)
                    : LyricsResult.Empty);
        });
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            Task.FromResult<IReadOnlyList<ResolvedTrackQuery>>(
            [
                new(
                    "Resolved Title",
                    "Resolved Artist",
                    "Resolved Album",
                    214,
                    0.95)
            ]));
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("resolved lyrics", result.Lyrics);
        Assert.Equal("resolved synced", result.SyncedLyrics);
        Assert.Equal(metadata, result.ResolvedMetadata);
        Assert.Equal(2, lyricsClient.Calls);
        Assert.Equal(1, resolver.Calls);
        Assert.Equal("Song Title", resolver.LastTitle);
        Assert.Equal(2, calls.Count);
        Assert.Equal("Resolved Title", calls[1].Title);
        Assert.Equal(214, calls[1].Duration);
    }

    [Fact]
    public async Task EnrichAsync_LocalLyricsHitDoesNotCallResolver()
    {
        var store = new FakeEnrichmentResultStore();
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            throw new InvalidOperationException("resolver must not be called"));
        var service = CreateService(store, metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("lyrics", result.Lyrics);
        Assert.Equal(0, resolver.Calls);
    }

    [Fact]
    public async Task EnrichAsync_ResolverMissKeepsEmptyLyrics()
    {
        var store = new FakeEnrichmentResultStore();
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(LyricsResult.Empty));
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            Task.FromResult<IReadOnlyList<ResolvedTrackQuery>>([]));
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Null(result.Lyrics);
        Assert.Equal(1, lyricsClient.Calls);
        Assert.Equal(1, resolver.Calls);
    }

    [Fact]
    public async Task EnrichAsync_CachedRecheckUsesResolvedMetadata()
    {
        var store = new FakeEnrichmentResultStore
        {
            CachedResult = Cached(null, "calm", ["ambient"], 2)
        };
        var callCount = 0;
        var lyricsClient = new FakeLyricsClient((title, _, _, _, _) =>
        {
            callCount++;
            return Task.FromResult(
                title == "Resolved Title"
                    ? new LyricsResult("late resolved lyrics", null)
                    : LyricsResult.Empty);
        });
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            Task.FromResult<IReadOnlyList<ResolvedTrackQuery>>(
            [
                new(
                    "Resolved Title",
                    "Resolved Artist",
                    null,
                    180,
                    0.95)
            ]));
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("late resolved lyrics", result.Lyrics);
        Assert.Equal(2, callCount);
        Assert.Equal(1, resolver.Calls);
        Assert.Equal(1, store.SetCalls);
    }

    [Fact]
    public async Task EnrichAsync_SecondResolvedCandidateIsTriedWhenFirstMisses()
    {
        var store = new FakeEnrichmentResultStore();
        var calls = 0;
        var lyricsClient = new FakeLyricsClient((title, _, _, _, _) =>
        {
            calls++;
            return Task.FromResult(
                title == "Second Title"
                    ? new LyricsResult("second lyrics", null)
                    : LyricsResult.Empty);
        });
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            Task.FromResult<IReadOnlyList<ResolvedTrackQuery>>(
            [
                new("First Title", "Artist", null, 180, 0.95),
                new("Second Title", "Artist", null, 180, 0.90)
            ]));
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Equal("second lyrics", result.Lyrics);
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task EnrichAsync_ProvidedYoutubeLyricsSkipLyricsClient()
    {
        var store = new FakeEnrichmentResultStore();
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            throw new InvalidOperationException("Lyrics client must not be called for YTM imports"));
        var publisher = new FakeLyricsFetchedPublisher();
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            publisher: publisher);

        var request = new SongImportedEvent(
            Guid.Parse("33333333-3333-3333-3333-333333333333"),
            Guid.Parse("44444444-4444-4444-4444-444444444444"),
            "youtube:abc123",
            "YouTube Song",
            "YouTube Artist",
            "YouTube Album",
            180,
            DateTimeOffset.UtcNow,
            "youtube-music",
            "abc123",
            "plain from ytm",
            "[00:01.00] synced from ytm");

        var result = await service.EnrichAsync(request, "session-1", CancellationToken.None);

        Assert.Equal("plain from ytm", result.Lyrics);
        Assert.Equal("[00:01.00] synced from ytm", result.SyncedLyrics);
        Assert.Equal(0, lyricsClient.Calls);
        Assert.Equal("plain from ytm", Assert.Single(publisher.Published).Lyrics);
    }

    [Fact]
    public async Task EnrichAsync_ResolverFailureDoesNotFailEnrichment()
    {
        var store = new FakeEnrichmentResultStore();
        var lyricsClient = new FakeLyricsClient((_, _, _, _, _) =>
            Task.FromResult(LyricsResult.Empty));
        var resolver = new FakeTrackMetadataResolver((_, _, _, _, _) =>
            throw new HttpRequestException("YouTube Music is unavailable"));
        var service = CreateService(
            store,
            lyricsClient: lyricsClient,
            metadataResolver: resolver);

        var result = await service.EnrichAsync(Import(), "session-1", CancellationToken.None);

        Assert.Null(result.Lyrics);
        Assert.Equal(1, lyricsClient.Calls);
        Assert.Equal(1, resolver.Calls);
        Assert.Equal(1, store.SetCalls);
    }

    private static TrackEnrichmentService CreateService(
        FakeEnrichmentResultStore store,
        FakeUserAiConnectionClient? connectionClient = null,
        FakeLyricsClient? lyricsClient = null,
        FakeTrackAnalysisService? analysisService = null,
        FakeLyricsFetchedPublisher? publisher = null,
        FakeTrackMetadataResolver? metadataResolver = null) =>
        new(
            store,
            connectionClient ?? new FakeUserAiConnectionClient((_, _) =>
                Task.FromResult(Connection())),
            lyricsClient ?? new FakeLyricsClient((_, _, _, _, _) =>
                Task.FromResult(new LyricsResult("lyrics", null))),
            analysisService ?? new FakeTrackAnalysisService((_, _, _, _) =>
                Task.FromResult(new TrackAnalysis("calm", ["ambient"], 2))),
            timeProvider: new FakeTimeProvider(Now),
            lyricsPublisher: publisher,
            metadataResolver: metadataResolver);

    private static AiConnectionSecret Connection() =>
        new(AiProvider.OpenAI, "gpt-test", "sk-test", null);

    private static TrackEnrichmentResult Cached(
        string? lyrics,
        string mood,
        IReadOnlyList<string> themes,
        int energy) =>
        new(
            lyrics,
            null,
            mood,
            themes,
            energy,
            SemanticSummaryBuilder.Build(
                "Song Title",
                "Artist",
                "Album",
                mood,
                themes,
                energy),
            new ResolvedTrackMetadata("Cached Title", "Cached Artist", "Cached Album", 180, false));

    private static SongImportedEvent Import() =>
        new(
            Guid.Parse("11111111-1111-1111-1111-111111111111"),
            Guid.Parse("22222222-2222-2222-2222-222222222222"),
            "local-1",
            "Song Title",
            "Artist",
            "Album",
            180,
            Now.AddMinutes(-1));
}
